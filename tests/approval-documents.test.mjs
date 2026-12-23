import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

const signature = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const photo = new Blob([Buffer.from(signature.split(',')[1], 'base64')]);

test('Approvals Print Documents groups approved reorder forms and photos once per selected job', async () => {
  // Exercise the actual POST and PDF renderers against isolated jobs and image storage.
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    resolve: { alias: { '@': resolve('.') } },
    plugins: [{
      name: 'approval-print-fixtures', enforce: 'pre',
      resolveId(id) {
        if (id === '@/lib/access' || /\/lib\/access(?:\.ts)?$/.test(id)) return '\0access';
        if (id === '@/lib/location-store' || /\/lib\/location-store(?:\.ts)?$/.test(id)) return '\0location';
        if (id === './storage') return '\0storage';
      },
      load(id) {
        if (id === '\0access') return [
          'export class ApiError extends Error { constructor(status,message){super(message);this.status=status} }',
          'export const apiError=e=>{if(!e.status)throw e;return Response.json({error:e.message},{status:e.status})};',
          'export const sameOrigin=()=>{},actor=async()=>({role:globalThis.__approvalPrint.role});',
          'export const jobFor=async(_,id)=>globalThis.__approvalPrint.jobs.get(id);',
        ].join('\n');
        if (id === '\0location') return 'export const requireLocation=async()=>{};';
        if (id === '\0storage') return [
          'export const bucket={head:async key=>({customMetadata:{jobId:globalThis.__approvalPrint.owner}})};',
          'export const storage=()=>({download:async key=>({data:globalThis.__approvalPrint.photo})});',
        ].join('\n');
      },
    }],
  });
  try {
    const { POST } = await vite.ssrLoadModule('/app/api/approval-documents/route.ts');
    const { blankLaborTemplate } = await vite.ssrLoadModule('/lib/labor-template.ts');
    const first = { id: crypto.randomUUID(), customer: 'Example East', number: '110011', stage: 'Incomplete' };
    const second = { id: crypto.randomUUID(), customer: 'Example West', number: '220022', stage: 'Closed' };
    const noForms = { id: crypto.randomUUID(), operations: {} };
    const report = { approved: true, status: 'Incomplete', certificate: {
      id: 'certificate-1', type: 'Incomplete', answers: Array(7).fill(true),
      customerName: first.customer, customerId: first.number, completedWindows: '1 and 2',
      customerSignatureDataUrl: signature, installerSignatureDataUrl: signature,
      signedAt: '2026-12-21T12:00:00Z', paymentAmount: 0,
    }};
    const form = { id: 'reorder-a', status: 'Approved', reason: 'Replace broken frame',
      items: [{ type: 'Frame', window: 'Kitchen', quantity: 1, serial: 'FRAME-123',
        photos: [{ key: 'image', name: 'Kitchen frame photo' }] }] };
    const excluded = [
      { status: 'Submitted' }, { status: 'Declined' }, { status: 'Correction requested' },
      { status: 'Approved', approvalDismissed: true },
    ].map((state, i) => ({ id: 'exclude-' + i, reason: 'EXCLUDED', ...state }));
    first.operations = {
      report, leadRenovation: { customerId: first.number, signatureDataUrl: signature },
      laborSheets: [{ status: 'Approved', lines: blankLaborTemplate(), approvedTotal: 0,
        packetJob: { ...first, operations: { report, reorders: [{ ...form, reason: 'EXCLUDED snapshot' }] } } }],
      reorders: [form, ...excluded, { ...form }, { id: 'reorder-b', status: 'Approved', reason: 'Second East reorder' }],
    };
    second.operations = { reorders: [{ id: 'reorder-c', status: 'Approved', reason: 'West reorder only' }] };
    noForms.operations.reorders = excluded;
    globalThis.__approvalPrint = { role: 'supervisor', owner: first.id, photo,
      jobs: new Map([first, second, noForms].map(job => [job.id, job])) };
    const print = (...jobIds) => POST(new Request('https://example.test/api/approval-documents', {
      method: 'POST', body: JSON.stringify({ jobIds }),
    }));
    const response = await print(first.id, first.id, second.id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    const doc = await getDocument({data: new Uint8Array(await response.arrayBuffer()), isEvalSupported: false, verbosity: 0}).promise;
    try {
      const pages = [];
      for (let i = 1; i <= doc.numPages; ++i) {
        const page = await doc.getPage(i);
        pages.push((await page.getTextContent()).items.map(item => item.str || '').join(' '));
        if (pages.at(-1).includes('Kitchen frame photo')) {
          assert.ok((await page.getOperatorList()).fnArray.includes(OPS.paintImageXObject));
        }
      }
      const text = pages.join('\n');
      assert.match(text, /INCOMPLETION CERTIFICATE/);
      assert.match(text, /Job Labor Sheet/);
      assert.match(text, /Lead Renovation Procedures Record/);
      assert.doesNotMatch(text, /EXCLUDED/);
      assert.equal(pages.filter(p => p.includes('Reason for reorder')).length, 3);
      const forms = pages.filter(p => p.includes('Contractor Reorder Form'));
      assert.match(forms[0], /110011.*Replace broken frame.*FRAME-123/);
      assert.match(forms[1], /110011.*Kitchen frame photo/);
      assert.match(forms[2], /110011.*Second East reorder/);
      assert.match(forms[3], /220022.*West reorder only/);
      assert.equal(forms.length, 4);
    } finally { await doc.destroy(); }
    globalThis.__approvalPrint.role = 'admin';
    assert.equal((await print(second.id)).status, 200);
    assert.equal((await print(noForms.id)).status, 409);
    globalThis.__approvalPrint.role = 'installer';
    assert.equal((await print(first.id)).status, 403);
  } finally {
    delete globalThis.__approvalPrint;
    await vite.close();
  }
});
