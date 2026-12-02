import inventoryItems from '@/lib/inventory/items.json';

const caulkingStocks = new Set(inventoryItems.filter(item => /caulk/i.test(item.name)).map(item => item.stock));
export function isCaulkingStock(stock: string) {
  return caulkingStocks.has(stock);
}
