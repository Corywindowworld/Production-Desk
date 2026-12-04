import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inventoryMember } from '@/lib/inventory/access';
import { apiError } from '@/lib/access';

export async function GET(request: Request) {
  try {
    const admin = await inventoryMember(request);
    const draftScope = createHash('sha256').update(admin.id).digest('hex');
    const html = await readFile(join(process.cwd(), 'lib/inventory/workspace.html'), 'utf8');
    return new Response(html.replace('production-desk-tampa-inventory-v1', `production-desk-tampa-inventory-v1-${draftScope}`), { headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Frame-Options': 'SAMEORIGIN',
    } });
  } catch (error) {
    return apiError(error);
  }
}
