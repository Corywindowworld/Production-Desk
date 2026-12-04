import {pageMember} from '@/lib/page-access';
import {InventoryWorkspace} from '@/components/inventory-workspace';

export const dynamic = 'force-dynamic';

export default async function InventoryPage() {
  await pageMember('/inventory');
  return <main className="workspace"><a href="/">Back to dashboard</a><h1>Inventory</h1><InventoryWorkspace /></main>;
}
