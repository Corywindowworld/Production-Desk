import {actor, type Member} from '@/lib/access';

export const inventoryMember = actor;

export function canReadInventoryReceipt(member: Member, payload: {installerId: string}) {
  return member.role !== 'installer' || payload.installerId === member.id;
}
