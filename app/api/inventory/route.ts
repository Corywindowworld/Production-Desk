import {readProfileDetails, drawnSignature} from '@/lib/account-profile';
import {isCaulkingStock} from '@/lib/inventory/caulk';
import {historicalReceiptId,easternReceiptTime} from '@/lib/inventory/source-receipt';
import priceDefaults from '@/lib/inventory/prices.json';
import {decodeInventoryReceiptPayload} from '@/lib/inventory/receipt-payload';
import { z } from 'zod';
import { database } from '@/db/raw';
import { apiError, ApiError, sameOrigin } from '@/lib/access';
import { inventoryMember, canReadInventoryReceipt } from '@/lib/inventory/access';
import inventoryItems from '@/lib/inventory/items.json';

const responseHeaders = { 'Cache-Control': 'private, no-store' };
const checkout = z.object({
  id: z.string().uuid(),
  signature: z.array(z.array(z.tuple([z.number().int().min(0).max(640), z.number().int().min(0).max(180)])).min(2).max(3000)).min(1).max(100).optional(),
  installerId: z.string().min(1).max(100),
  sourceOrderNumber:z.string().regex(/^\d{1,20}$/).optional(),
  sourceOccurredAt:z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/).optional(),
  sourceIssuedBy:z.string().trim().min(1).max(100).optional(),
  sourceNote:z.string().trim().max(1000).optional(),
  paymentMethod: z.literal('Payroll deduction').default('Payroll deduction'),
  reference: z.string().trim().max(100).default(''),
  lines: z.array(z.object({
    stock: z.string().min(1).max(100),
    quantity: z.number().int().min(-100000).max(100000).refine(quantity => quantity !== 0, 'Quantity cannot be zero.'),
    unitPriceCents: z.number().int().min(0).max(100000),
    unitsPerQuantity: z.union([z.literal(1),z.literal(12)]).optional(),
  }).strict()).min(1).max(inventoryItems.length),
}).strict();

function failure(error: unknown) {
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return Response.json({ error: 'Check the installer, quantities, unit prices, and deduction details.' }, { status: 400 });
  }
  if ((error as { code?: string })?.code === '42P01') {
    return Response.json({ error: 'Set up the trim checkout database to start recording receipts.', setupRequired: true }, { status: 503 });
  }
  return apiError(error);
}

export async function GET(request: Request) {
  try {
    const member = await inventoryMember(request);
    const db = database();
    const installers = await db.prepare("SELECT id, name, role FROM members WHERE role IN ('installer','admin','supervisor') AND active=1 ORDER BY name, id").all();
    const receipts = await db.prepare('SELECT receipt_number::text, created_at, payload FROM production.inventory_trim_checkouts ORDER BY receipt_number DESC').all();
    return Response.json({ me:{id:member.id,role:member.role}, catalog:inventoryItems, priceDefaults, installers: installers.results.filter(installer => member.role !== "installer" || installer.id === member.id), receipts: receipts.results.map(receipt => ({...receipt, payload:decodeInventoryReceiptPayload(receipt.payload)})).filter(receipt => canReadInventoryReceipt(member,receipt.payload)) }, { headers: responseHeaders });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const admin = await inventoryMember(request);
    const text = await request.text();
    if (text.length > 100000) throw new ApiError(413, 'Checkout is too large.');
    const input = checkout.parse(JSON.parse(text));
    const historical=Boolean(input.sourceOrderNumber || input.sourceOccurredAt || input.sourceIssuedBy || input.sourceNote);
    if(historical && admin.role!=='admin')throw new ApiError(403,'Only administrators can enter historical receipt details.');
    if(historical && (!input.sourceOrderNumber || !input.sourceOccurredAt))throw new ApiError(400,'Enter the source order number and original receipt date/time.');
    const receiptId=input.sourceOrderNumber ? historicalReceiptId(input.sourceOrderNumber) : input.id;
    const occurredAt=input.sourceOccurredAt ? easternReceiptTime(input.sourceOccurredAt) : null;
    const reference=input.sourceOrderNumber ? 'Legacy order #'+input.sourceOrderNumber : input.reference;

    if (admin.role === "installer" && input.installerId !== admin.id) throw new ApiError(403,"You can record materials only for your own account.");
    if (new Set(input.lines.map(line => line.stock)).size !== input.lines.length) {
      throw new ApiError(400, 'Combine quantities for duplicate material items.');
    }

    const receipt = await database().transaction(async tx => {
      const installer = await tx.prepare("SELECT name, role, profile_details FROM members WHERE id=? AND active=1 AND role IN ('installer','admin','supervisor') FOR SHARE").bind(input.installerId).first();
      if (!installer) throw new ApiError(400, 'Choose an active recipient.');
      const noCharge = installer.role === 'admin' || installer.role === 'supervisor';
      const lines = input.lines.map(line => {
        const item = inventoryItems.find(item => item.stock === line.stock);
        if (!item) throw new ApiError(400, 'Choose a valid material stock number.');
        const caulking = isCaulkingStock(line.stock);
        // Preserve legacy colored-caulk receipts that predate explicit unit selection.
        const unitsPerQuantity = caulking ? (line.unitsPerQuantity ?? (line.stock === 'White Caulk' ? 12 : 1)) : 1;
        const unitPriceCents = noCharge ? 0 : caulking && !historical ? (unitsPerQuantity === 12 ? 2100 : 175) : line.unitPriceCents;
        if (!caulking && line.unitsPerQuantity === 12) throw new ApiError(400,'Choose a box unit only for caulking items.');
        const unitLabel = caulking ? (unitsPerQuantity === 12 ? ' (Box of 12)' : ' (Tube)') : '';
        return { ...line, unitPriceCents, ...(caulking ? {unitsPerQuantity} : {}),
          description: item.name + unitLabel + (line.quantity < 0 ? " (Return)" : ""),
          inventoryQuantityChange: -line.quantity * unitsPerQuantity, totalCents: line.quantity * unitPriceCents };
      });
      const totalCents = lines.reduce((total, line) => total + line.totalCents, 0);

      await tx.prepare('SELECT pg_advisory_xact_lock(620261215, hashtext(?))').bind(receiptId).first();
      const prior = await tx.prepare('SELECT receipt_number::text, created_at, created_by, payload FROM production.inventory_trim_checkouts WHERE id=?').bind(receiptId).first();
      if (prior) {
        const data = decodeInventoryReceiptPayload(prior.payload);
        const matchingLines = data.lines.length === lines.length && lines.every((line, index) =>
          data.lines[index].stock === line.stock && data.lines[index].quantity === line.quantity &&
          data.lines[index].unitPriceCents === line.unitPriceCents &&
          (data.lines[index].unitsPerQuantity ?? (line.stock === "White Caulk" ? 12 : 1)) === (line.unitsPerQuantity ?? 1));
        if (prior.created_by !== admin.id || data.installerId !== input.installerId ||
            data.paymentMethod !== (noCharge ? 'No charge' : input.paymentMethod) || data.reference !== reference || (occurredAt && new Date(prior.created_at).toISOString() !== occurredAt) || !matchingLines) {
          throw new ApiError(409, 'This checkout was already saved. Review receipt history before recording another checkout.');
        }
        return { receipt_number: prior.receipt_number, created_at: prior.created_at, payload: data };
      }

      const profileSignature = installer.role === 'installer' && !historical && !input.signature
        ? drawnSignature.safeParse(readProfileDetails(installer.profile_details).savedDrawnSignature)
        : null;
      const payload = {
        ...(profileSignature?.success ? {profileSignature:profileSignature.data} : {}),
        installerId: input.installerId,
        installerName: installer.name,
        ...(noCharge ? {noCharge:true, recipientRole:installer.role} : {}),
        ...(!noCharge && input.signature ? {signature:input.signature} : {}),
        issuedBy: input.sourceIssuedBy || admin.name,
        paymentMethod: noCharge ? 'No charge' : input.paymentMethod,
        reference,
        ...(historical ? {sourceOrderNumber:input.sourceOrderNumber,sourceNote:input.sourceNote || ""} : {}),
        lines,
        totalCents,
      };
      if(occurredAt){
        return tx.prepare('INSERT INTO production.inventory_trim_checkouts (id, created_at, created_by, payload) VALUES (?, ?::timestamptz, ?, ?::text::jsonb) RETURNING receipt_number::text, created_at, payload')
          .bind(receiptId,occurredAt,admin.id,JSON.stringify(payload)).first();
      }
      return tx.prepare('INSERT INTO production.inventory_trim_checkouts (id, created_by, payload) VALUES (?, ?, ?::text::jsonb) RETURNING receipt_number::text, created_at, payload')
        .bind(receiptId, admin.id, JSON.stringify(payload)).first();
    });
    return Response.json({ receipt:{...receipt, payload:decodeInventoryReceiptPayload(receipt.payload)} }, { headers: responseHeaders });
  } catch (error) {
    return failure(error);
  }
}
