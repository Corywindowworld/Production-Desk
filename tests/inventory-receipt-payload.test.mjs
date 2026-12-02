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
function api(db, member=admin) {
  return load('app/api/inventory/route.ts',{
    '@/lib/inventory/receipt-payload':{decodeInventoryReceiptPayload:decode},
    '@/db/raw':{database:()=>db},
    '@/lib/inventory/prices.json':{effectiveAt:'2026-12-02',prices:{}},
    '@/lib/access':{apiError,ApiError,sameOrigin:()=>{}},
    '@/lib/inventory/access':load('lib/inventory/access.ts',{'@/lib/access':{actor:async()=>member,ApiError}}),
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
      '@/lib/inventory/access':{inventoryMember:async()=>admin,canReadInventoryReceipt:()=>true},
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

const installer={id:'installer-1',name:'Test Installer',role:'installer'};
const accessFor = member => load('lib/inventory/access.ts',{'@/lib/access':{actor:async()=>member,ApiError}});
test('installer inventory lists only their own receipts and installer identity',async()=>{
 const other={...receipt,receipt_number:'2',payload:JSON.stringify({...payload,installerId:'installer-2'})};
 const db={prepare:sql=>({all:async()=>({results:sql.includes('FROM members')?[{id:'installer-1',name:'Test'},{id:'installer-2',name:'Other'}]:[receipt,other]})})};
 const response=await api(db,installer).GET(new Request('https://example.test/api/inventory'));
 const data=await response.json();
 assert.deepEqual(data.receipts.map(r=>r.receipt_number),['1']);
 assert.deepEqual(data.installers.map(i=>i.id),['installer-1']);
});
test('installer cannot submit checkout against another installer',async()=>{
 const response=await api({},installer).POST(new Request('https://example.test/api/inventory',{method:'POST',body:JSON.stringify({
  id:'eab6e988-cab5-48d4-92bf-1af93fd0e097',installerId:'installer-2',lines:[{stock:'White Caulk',quantity:1,unitPriceCents:100}]
 })}));
 assert.equal(response.status,403);
});
test('direct receipt download checks installer ownership',async()=>{
 const route=load('app/api/inventory/receipt/route.ts',{
  '@/lib/inventory/receipt-payload':{decodeInventoryReceiptPayload:decode},
  '@/db/raw':{database:()=>({prepare:()=>({bind:()=>({first:async()=>({...receipt,payload:JSON.stringify({...payload,installerId:'installer-2'})})})})})},
  '@/lib/access':{apiError,ApiError},
  '@/lib/inventory/access':accessFor(installer),
  '@/lib/inventory/receipt':{materialReceiptHtml:()=>{throw Error('Must reject before rendering');}},
 });
 assert.equal((await route.GET(new Request('https://example.test/api/inventory/receipt?number=1&format=pdf'))).status,403);
});
test('receipt batch combines selected PDFs and rejects any other installer receipt',async()=>{
 const {PDFDocument}=require('pdf-lib');
 const document=await PDFDocument.create();document.addPage([612,792]);const bytes=await document.save();
 for(const other of [false,true]){
  const rows=[receipt,{...receipt,receipt_number:'2',payload:JSON.stringify({...payload,installerId:other?'installer-2':'installer-1'})}];
  let rendered=0;
  const route=load('app/api/inventory/receipts/pdf/route.ts',{
   '@/db/raw':{database:()=>({prepare:()=>({bind:()=>({all:async()=>({results:rows})})})})},
   '@/lib/access':{apiError,ApiError,sameOrigin:()=>{}},
   '@/lib/inventory/access':accessFor(installer),
   '@/lib/inventory/receipt-payload':{decodeInventoryReceiptPayload:decode},
   '@/lib/inventory/receipt':{materialReceiptPdf:async()=>{rendered++;return bytes;}},
  });
  const response=await route.POST(new Request('https://example.test/api/inventory/receipts/pdf',{method:'POST',body:JSON.stringify({receiptNumbers:['1','2']})}));
  assert.equal(response.status,other?403:200);
  assert.equal(rendered,other?0:2);
  if(!other)assert.equal((await PDFDocument.load(await response.arrayBuffer())).getPageCount(),2);
 }
});
test('every account role can enter inventory while installers retain receipt ownership',async()=>{
 for(const role of ['admin','office','production_assistant','supervisor','installer','warehouse','service_tech','service_manager']){
  const member={id:'test',role};const access=accessFor(member);
  assert.equal((await access.inventoryMember(new Request('https://example.test/api/inventory'))).role,role);
  assert.equal(access.canReadInventoryReceipt(member,{installerId:'other'}),role!=='installer');
 }
});

test('receipt controls filter a full year and batch exactly the selected receipts',async()=>{
 const vm=await import('node:vm');
 const html=readFileSync('lib/inventory/workspace.html','utf8');
 assert.ok(html.includes('<div id="physical-count" hidden>'));
 assert.ok(html.includes('<section id="trim-checkout">'));
 assert.match(html,/loadControls\(\);\s*loadCheckout\(\);\s*<\/script>/);
 const controls={};
 const element=(tag,text)=>({tag,text,children:[],style:{},value:'',disabled:false,append(...children){this.children.push(...children);},replaceChildren(){this.children=[];},setAttribute(){},remove(){},click(){}});
 for(const id of ['receipt-date','receipt-year','receipt-period','receipt-installer','receipt-history','batch-status','download-receipts','select-receipts','clear-receipts','receipt'])controls[id]=element('div');
 controls['receipt-period'].value='year';controls['receipt-year'].value='2026';controls['receipt-installer'].value='installer-1';
 let submitted;
 const context=vm.createContext({
  Map,Set,Date,Intl,Object,JSON,Error,byId:id=>controls[id],element,dollars:n=>String(n),showReceipt:()=>{},
  document:{body:{append(){}}},URL:{createObjectURL:()=>'',revokeObjectURL(){}},setTimeout:()=>{},
  fetch:async(url,options)=>{submitted=JSON.parse(options.body);return {ok:true,blob:async()=>new Blob(['pdf'])};},
 });
 vm.runInContext(html.slice(html.indexOf('function receiptDay('),html.indexOf('function rememberItemPrices()')),context);
 vm.runInContext('const receiptList = new Map();',context);
 vm.runInContext(html.slice(html.indexOf('const selectedReceipts ='),html.indexOf('async function inventoryRequest')),context);
 vm.runInContext(`
 receiptList.set('1',{receipt_number:'1',created_at:'2026-01-01T12:00:00Z',payload:{installerId:'installer-1',installerName:'Test',totalCents:1000}});
 receiptList.set('2',{receipt_number:'2',created_at:'2026-12-01T12:00:00Z',payload:{installerId:'installer-1',installerName:'Test',totalCents:-250}});
 receiptList.set('3',{receipt_number:'3',created_at:'2025-12-31T12:00:00Z',payload:{installerId:'installer-1',totalCents:100}});
 receiptList.set('4',{receipt_number:'4',created_at:'2026-12-01T12:00:00Z',payload:{installerId:'installer-2',totalCents:100}});
 `,context);
 controls['receipt-year'].value='2026';
 controls['select-receipts'].onclick();
 assert.equal(controls['receipt-history'].children.length,2);
 assert.equal(controls['batch-status'].textContent,'2 receipts selected - Net total 750');
 await controls['download-receipts'].onclick();
 assert.deepEqual(submitted.receiptNumbers,['1','2']);
 controls['receipt-period'].value='day';controls['receipt-date'].value='2026-12-01';
 controls['receipt-date'].onchange();
 assert.equal(controls['receipt-history'].children.length,1);
 assert.equal(controls['download-receipts'].disabled,true);
});
test('service account authentication allows Inventory API routes',async()=>{
 const access=load('lib/access.ts',{
  '@/lib/auth-session':{currentSession:async()=>({id:'service-1',role:'service_tech',name:'Service',active:1})},
  '@/db/raw':{database:()=>({})},
 });
 assert.equal((await access.actor(new Request('https://example.test/api/inventory/receipts/pdf'))).role,'service_tech');
});
