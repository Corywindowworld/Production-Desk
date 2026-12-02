import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { database } from '@/db/raw';
import { apiError, sameOrigin } from '@/lib/access';
import { inventoryMember } from '@/lib/inventory/access';

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    await inventoryMember(request);
    const migration = await readFile(join(process.cwd(), 'supabase/migrations/016_inventory_trim_checkouts.sql'), 'utf8');
    await database().transaction(async tx => {
      await tx.prepare('SELECT pg_advisory_xact_lock(820260902)').first();
      for (const statement of migration.split(';').map(sql => sql.trim()).filter(Boolean)) {
        await tx.prepare(statement).run();
      }
    });
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return apiError(error);
  }
}
