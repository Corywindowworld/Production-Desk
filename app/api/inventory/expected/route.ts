import {database} from '@/db/raw';
import {apiError, ApiError} from '@/lib/access';
import {inventoryMember} from '@/lib/inventory/access';
import {decodeInventoryReceiptPayload} from '@/lib/inventory/receipt-payload';
import {expectedInventory} from '@/lib/inventory/expected';
import baseline from '@/lib/inventory/baseline-2026-11-30.json';
import catalog from '@/lib/inventory/items.json';

export async function GET(request: Request) {
  try {
    const member = await inventoryMember(request);
    if (member.role !== 'admin') throw new ApiError(403,'Expected inventory counts are available to administrators.');
    const result = await database().prepare(
      'SELECT receipt_number::text, created_at, payload FROM production.inventory_trim_checkouts WHERE created_at>=?::timestamptz ORDER BY receipt_number'
    ).bind(baseline.movementsFrom).all();
    const receipts = result.results.map(row => ({...row,payload:decodeInventoryReceiptPayload(row.payload)}));
    return Response.json(expectedInventory(baseline,catalog,receipts),{headers:{'Cache-Control':'private, no-store'}});
  } catch (error) { return apiError(error); }
}
