import { actor, ApiError } from '@/lib/access';

export async function inventoryAdmin(request: Request) {
  const member = await actor(request);
  if (member.role !== 'admin') throw new ApiError(403, 'Administrator access required.');
  return member;
}
