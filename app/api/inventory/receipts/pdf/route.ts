import {z} from 'zod';
import {PDFDocument} from 'pdf-lib';
import {database} from '@/db/raw';
import {apiError, ApiError, sameOrigin} from '@/lib/access';
import {inventoryMember, canReadInventoryReceipt} from '@/lib/inventory/access';
import {decodeInventoryReceiptPayload} from '@/lib/inventory/receipt-payload';
import {materialReceiptPdf} from '@/lib/inventory/receipt';

export const maxDuration = 300;

const batch = z.object({
  receiptNumbers:z.array(z.string().regex(/^\d{1,19}$/)).min(1).max(10000),
}).strict();

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const member = await inventoryMember(request);
    const input = batch.parse(await request.json());
    const numbers = [...new Set(input.receiptNumbers)];
    const result = await database().prepare(
      'SELECT receipt_number::text, created_at, payload FROM production.inventory_trim_checkouts WHERE receipt_number IN (' +
      numbers.map(() => '?').join(',') + ') ORDER BY created_at, receipt_number'
    ).bind(...numbers).all();
    if (result.results.length !== numbers.length) throw new ApiError(404,'One or more receipts could not be found.');
    const receipts = result.results.map(row => ({...row,payload:decodeInventoryReceiptPayload(row.payload)}));
    if (receipts.some(receipt => !canReadInventoryReceipt(member,receipt.payload))) {
      throw new ApiError(403,'You can download only receipts assigned to your account.');
    }
    const combined = await PDFDocument.create();
    for (const receipt of receipts) {
      const document = await PDFDocument.load(await materialReceiptPdf(receipt));
      const pages = await combined.copyPages(document,document.getPageIndices());
      for (const page of pages) combined.addPage(page);
    }
    return new Response(Buffer.from(await combined.save()), {headers:{
      'Content-Type':'application/pdf',
      'Content-Disposition':'attachment; filename="Material-Receipts.pdf"',
      'Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff',
    }});
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({error:'Select receipts to download.'},{status:400});
    return apiError(error);
  }
}
