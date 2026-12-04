import { actor, apiError, ApiError, sameOrigin } from '@/lib/access';
import { database } from '@/db/raw';

const meetingEnds = Date.parse('2026-12-11T12:00:00-05:00');
const confirmationId = (memberId: string) => 'installer-meeting-2026-12-11:' + memberId;
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  try {
    const member = await actor(request);
    let pending = false;
    if (member.role === 'installer' && Date.now() < meetingEnds) {
      const confirmation = await database().prepare('SELECT id FROM account_audit WHERE id=?')
        .bind(confirmationId(member.id)).first();
      pending = !confirmation;
    }
    return Response.json({ pending }, { headers });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const member = await actor(request);
    if (member.role !== 'installer') throw new ApiError(403, 'Installer account required.');
    await database().prepare(
      'INSERT INTO account_audit (id, actor_id, member_id, action, created) VALUES (?,?,?,?,?) ON CONFLICT (id) DO NOTHING'
    ).bind(confirmationId(member.id), member.id, member.id,
      'Confirmed December 11 installer meeting flyer', new Date().toISOString()).run();
    return Response.json({ confirmed: true }, { headers });
  } catch (error) {
    return apiError(error);
  }
}
