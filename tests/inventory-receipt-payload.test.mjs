import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import Module, {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const ts=require('typescript');
function load(file, stubs={}) {
  const mod=new Module(path.resolve(file));
  mod.paths=Module._nodeModulePaths(process.cwd());
  mod.require=name=>Object.hasOwn(stubs,name)?stubs[name]:require(name);
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText,path.resolve(file));
  return mod.exports;
}
const {decodeInventoryReceiptPayload:decode}=load('lib/inventory/receipt-payload.ts');
const payload={installerId:'installer-1',installerName:'Test Installer',issuedBy:'Admin',paymentMethod:'Payroll deduction',reference:'',totalCents:1250,
  lines:[{stock:'White Caulk',description:'White Caulk',quantity:2,unitPriceCents:625,totalCents:1250}]};
const receipt={receipt_number:'1',created_at:'2026-12-01T14:00:00Z',payload:JSON.stringify(payload)};
const admin={id:'admin-1',name:'Admin'};
const apiError=e=>Response.json({error:e.message},{status:e.status||500});
class ApiError extends Error {constructor(status,message){super(message);this.status=status;}}
function api(db) {
  return load('app/api/inventory/route.ts',{
    '@/lib/inventory/receipt-payload':{decodeInventoryReceiptPayload:decode},
    '@/db/raw':{database:()=>db},
    '@/lib/inventory/prices.json':{effectiveAt:'2026-12-02',prices:{}},
    '@/lib/access':{apiError,ApiError,sameOrigin:()=>{}},
    '@/lib/inventory/access':{inventoryAdmin:async()=>admin},
    '@/lib/inventory/items.json':[{stock:'White Caulk',name:'White Caulk'}],
  });
}
test('decodes object, JSON text, and double-encoded legacy receipts without changing prices',()=>{
  for (const input of [payload,JSON.stringify(payload),JSON.stringify(JSON.stringify(payload))])
    assert.deepEqual(decode(input),payload);
  assert.throws(()=>decode({lines:null}));
});
test('history returns decoded line items so saved-price lookup can iterate',async()=>{
  const db={prepare:sql=>({all:async()=>({results:sql.includes('FROM members')?[]:[receipt]})})};
  const response=await api(db).GET(new Request('https://example.test/api/inventory'));
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.receipts[0].payload.lines[0].unitPriceCents,625);
  assert.equal([...body.receipts[0].payload.lines].length,1);
});
for (const retry of [false,true]) test(retry?'retries decode existing receipts and preserve duplicate protection':'new checkout returns decoded receipt and inserts JSON through text cast',async()=>{
  let inserted=false;
  const db={transaction:async fn=>fn(db),prepare:sql=>({bind(...args){return {first:async()=>{
    if(sql.includes('WHERE id=?') && sql.includes('inventory_trim_checkouts'))return retry?{...receipt,created_by:admin.id}:null;
    if(sql.includes('SELECT name FROM members'))return {name:payload.installerName};
    if(sql.startsWith('INSERT')){assert.ok(sql.includes('?::text::jsonb'));assert.deepEqual(JSON.parse(args[2]),{...payload,lines:payload.lines.map(line=>({...line,inventoryQuantityChange:-line.quantity}))});inserted=true;return receipt;}
    return null;
  }};},first:async()=>null})};
  const response=await api(db).POST(new Request('https://example.test/api/inventory',{method:'POST',body:JSON.stringify({id:'eab6e988-cab5-48d4-92bf-1af93fd0e097',installerId:payload.installerId,lines:payload.lines.map(({stock,quantity,unitPriceCents})=>({stock,quantity,unitPriceCents}))})}));
  assert.equal(response.status,200);
  assert.deepEqual((await response.json()).receipt.payload,payload);
  assert.equal(inserted,!retry);
});
test('receipt print endpoint decodes stored JSON before rendering HTML or PDF',async()=>{
  for(const format of ['', '&format=pdf']) {
    const route=load('app/api/inventory/receipt/route.ts',{
      '@/lib/inventory/receipt-payload':{decodeInventoryReceiptPayload:decode},
      '@/db/raw':{database:()=>({prepare:()=>({bind:()=>({first:async()=>({...receipt})})})})},
      '@/lib/access':{apiError,ApiError},
      '@/lib/inventory/access':{inventoryAdmin:async()=>admin},
      '@/lib/inventory/receipt':{
        materialReceiptHtml:r=>{assert.deepEqual(r.payload,payload);return '<html>receipt</html>';},
        materialReceiptPdf:async r=>{assert.deepEqual(r.payload,payload);return Uint8Array.from([37,80,68,70]);},
      },
    });
    const response=await route.GET(new Request('https://example.test/api/inventory/receipt?number=1'+format));
    assert.equal(response.status,200);
  }
});

test('returned materials retain negative quantity and credit totals',()=>{
 const returned={...payload,totalCents:-3125,lines:[{...payload.lines[0],quantity:-5,totalCents:-3125,inventoryQuantityChange:5}]};
 assert.deepEqual(decode(JSON.stringify(returned)),returned);
 assert.throws(()=>decode({...returned,lines:[{...returned.lines[0],quantity:0}]}));
});
