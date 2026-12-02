type CountItem = {stock:string; name:string; quantity:number};
type CatalogItem = {stock:string; name:string};
type Receipt = {receipt_number:string; created_at:string | Date; payload:{lines:{stock:string; description:string; quantity:number; unitsPerQuantity?:number}[]}};
type Baseline = {countDate:string; movementsFrom:string; items:CountItem[]; checkoutUnitsPerQuantity:Record<string,number>};

export function expectedInventory(baseline: Baseline, catalog: CatalogItem[], receipts: Receipt[]) {
  const key = (stock:string) => stock.trim().toLowerCase();
  const opening = new Map(baseline.items.map(item => [key(item.stock),item]));
  const rows = new Map<string,{stock:string; name:string; startingQuantity:number|null; issued:number; returned:number}>();
  for (const item of [...baseline.items,...catalog]) {
    const id = key(item.stock);
    if (!rows.has(id)) rows.set(id,{stock:item.stock,name:item.name,startingQuantity:opening.get(id)?.quantity ?? null,issued:0,returned:0});
  }
  let receiptCount = 0;
  const seen = new Set<string>();
  const from = new Date(baseline.movementsFrom).getTime();
  for (const receipt of receipts) {
    if (seen.has(receipt.receipt_number) || new Date(receipt.created_at).getTime() < from) continue;
    seen.add(receipt.receipt_number);
    receiptCount++;
    for (const line of receipt.payload.lines) {
      const id = key(line.stock);
      let row = rows.get(id);
      if (!row) {
        row = {stock:line.stock,name:line.description,startingQuantity:null,issued:0,returned:0};
        rows.set(id,row);
      }
      const units = line.quantity * (line.unitsPerQuantity ?? baseline.checkoutUnitsPerQuantity[id] ?? 1);
      if (units > 0) row.issued += units;
      else row.returned -= units;
    }
  }
  return {
    countDate:baseline.countDate,
    movementsFrom:baseline.movementsFrom,
    receiptCount,
    calculatedAt:new Date().toISOString(),
    items:[...rows.values()].map(row => ({
      ...row,
      expectedQuantity:row.startingQuantity === null ? null : row.startingQuantity - row.issued + row.returned,
    })),
  };
}
