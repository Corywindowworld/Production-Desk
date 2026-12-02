import {decodeInventoryReceiptPayload} from '@/lib/inventory/receipt-payload';
import {database} from '@/db/raw';
import {apiError, ApiError} from '@/lib/access';
import {inventoryMember, canReadInventoryReceipt} from '@/lib/inventory/access';
import {materialReceiptHtml, materialReceiptPdf} from '@/lib/inventory/receipt';

export async function GET(request: Request) {
  try {
    const member = await inventoryMember(request);
    const params = new URL(request.url).searchParams;
    const number = params.get('number') || '';
    if (!/^\d{1,19}$/.test(number)) throw new ApiError(400, 'Choose a valid receipt number.');
    const receipt = await database().prepare('SELECT receipt_number::text, created_at, payload FROM production.inventory_trim_checkouts WHERE receipt_number=?')
      .bind(number).first();
    if (!receipt) throw new ApiError(404, 'Receipt not found.');
    receipt.payload = decodeInventoryReceiptPayload(receipt.payload);
    if (!canReadInventoryReceipt(member,receipt.payload)) throw new ApiError(403,"You can view only receipts assigned to your account.");
    const headers = {'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff'};
    if (params.get('format') === 'pdf') {
      return new Response(Buffer.from(await materialReceiptPdf(receipt)), {headers:{
        ...headers,'Content-Type':'application/pdf',
        'Content-Disposition':`attachment; filename="Material-Receipt-${number}.pdf"`,
      }});
    }
    return new Response(materialReceiptHtml(receipt), {headers:{
      ...headers,'Content-Type':'text/html; charset=utf-8','X-Frame-Options':'SAMEORIGIN',
    }});
  } catch (error) { return apiError(error); }
}
