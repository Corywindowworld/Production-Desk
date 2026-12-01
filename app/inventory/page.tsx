import { redirect } from 'next/navigation';
import { pageMember } from '@/lib/page-access';

export const dynamic = 'force-dynamic';

export default async function InventoryPage() {
  const member = await pageMember('/inventory');
  if (member.role !== 'admin') redirect('/');
  redirect("/?tab=Inventory");
}
