import {certificateLogoPng} from '@/lib/certificate-logo';
import {PDFDocument, StandardFonts, rgb} from 'pdf-lib';

const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
const money = (cents: number) => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const date = (value: string) => new Date(value).toLocaleString('en-US',{timeZone:'America/New_York'});
type Receipt = {
  receipt_number: string; created_at: string;
  payload: {noCharge?:boolean; signature?:number[][][]; profileSignature?:string; installerName:string; issuedBy:string; totalCents:number;
    lines:{stock:string;description:string;quantity:number;unitPriceCents:number;totalCents:number}[]};
};

export function materialReceiptHtml(receipt: Receipt) {
  const data = receipt.payload;
  const signature = data.signature?.map(stroke => {
    const points = stroke.map(([x,y]) => Number(x) + ',' + Number(y)).join(' ');
    return '<polyline points="' + points + '" fill="none" stroke="#172b41" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>';
  }).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Material Receipt ${esc(receipt.receipt_number)}</title>
<style>@page{size:letter portrait;margin:.65in}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#111;font:11pt Arial,sans-serif}.sheet{width:100%;max-width:8.5in;margin:0 auto;padding:.3in}.title{text-align:center;font-family:Georgia,serif;font-size:21pt;margin:0 0 5px}.subtitle{text-align:center;font-weight:bold;margin:0 0 16px}.logo{float:left;width:38px;height:38px;margin-right:10px}.top{clear:both;display:grid;grid-template-columns:1.25fr 1fr;gap:10px 14px;margin:14px 0 20px;font-size:12pt;line-height:1.35}.field{border-bottom:1px solid #111;padding:4px 0;overflow-wrap:anywhere;min-width:0}.prominent{font-size:14pt;font-weight:700}table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}th,td{border-bottom:1px solid #bbb;padding:7px 5px;vertical-align:top;text-align:left;overflow-wrap:anywhere}th{border-top:2px solid #222;border-bottom:1px solid #222}tr{break-inside:avoid}.number{text-align:right}.total{border-top:2px solid #222;margin-top:16px;padding-top:10px;text-align:right;font-size:14pt;font-weight:bold;break-inside:avoid}.small{font-size:10pt;color:#444;margin-top:20px}.footer{border-top:1px solid #555;padding-top:6px}@media print{.sheet{width:100%;max-width:7.2in;padding:.2in;margin:0 auto}html,body{width:auto;overflow:visible}}</style></head><body><main class="sheet">
<img class="logo" alt="Window World" src="data:image/png;base64,${certificateLogoPng}">
<h1 class="title">Window World Material Receipt</h1><p class="subtitle">TAMPA BAY</p>
<div class="top"><div class="field prominent">${data.noCharge ? 'Issued to' : 'Installer'}: ${esc(data.installerName)}</div><div class="field">Issued by: ${esc(data.issuedBy)}</div><div class="field">Date: ${esc(date(receipt.created_at))}</div></div>
<table><colgroup><col style="width:22%"><col style="width:36%"><col style="width:10%"><col style="width:16%"><col style="width:16%"></colgroup><thead><tr><th>Stock #</th><th>Material</th><th class="number">Qty</th><th class="number">Unit price</th><th class="number">Amount</th></tr></thead><tbody>
${data.lines.map(line=>`<tr><td>${esc(line.stock)}</td><td>${esc(line.description)}</td><td class="number">${esc(line.quantity)}</td><td class="number">${money(line.unitPriceCents)}</td><td class="number">${money(line.totalCents)}</td></tr>`).join('')}
</tbody></table><p class="total">Total: ${money(data.totalCents)}</p>${data.noCharge ? '<p>No charge</p>' : ''}
${data.profileSignature ? '<div style="break-inside:avoid"><img alt="Installer signature on file" style="display:block;width:275px;max-width:100%" src="' + esc(data.profileSignature) + '">Installer signature on file &mdash; ' + esc(data.installerName) + '</div>' : ''}
${signature ? '<div style="break-inside:avoid"><svg style="display:block;width:275px;max-width:100%" viewBox="0 0 640 180">' + signature + '</svg>Installer signature &mdash; ' + esc(data.installerName) + '</div>' : ''}
<p class="small footer">Production Desk &middot; Material checkout receipt &middot; Record #${esc(receipt.receipt_number)}</p></main></body></html>`;
}

export async function materialReceiptPdf(receipt: Receipt) {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const serif = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const logo = await pdf.embedPng(Buffer.from(certificateLogoPng,'base64'));
  const clean = (value: unknown) => String(value ?? '').replace(/[\r\n\t]/g,' ').replace(/[^\x20-\x7e]/g,' ');
  let page = pdf.addPage([612,792]), y=744;
  const left=48, right=564;
  const text = (value: unknown,x:number,top:number,size=10,font=regular) => page.drawText(clean(value),{x,y:top-size,size,font,color:rgb(.05,.05,.05)});
  const wrap = (value: unknown,width:number,size=10) => {
    const output:string[]=[];let line='';
    for (const word of clean(value).split(/\s+/)) {
      // Split long stock codes too so every cell remains inside its column.
      for (const chunk of word.match(/.{1,18}/g) || ['']) {
        const next=line?line+' '+chunk:chunk;
        if (regular.widthOfTextAtSize(next,size)>width && line) {output.push(line);line=chunk;} else line=next;
      }
    }
    output.push(line);return output;
  };
  const rule = (top:number) => page.drawLine({start:{x:left,y:top},end:{x:right,y:top},thickness:.6,color:rgb(.3,.3,.3)});
  const footer = () => text('Production Desk - Material Receipt #'+receipt.receipt_number,left,56,9);
  const heading = () => {
    page.drawImage(logo,{x:left,y:706,width:38,height:38});
    const title='Window World Material Receipt';
    text(title,(612-serif.widthOfTextAtSize(title,21))/2,744,21,serif);
    text('TAMPA BAY',268,716,10,bold);
    y=680;
    for (const [label,value] of [[receipt.payload.noCharge ? 'Issued to' : 'Installer',receipt.payload.installerName],['Issued by',receipt.payload.issuedBy],['Date',date(receipt.created_at)]]) {
      for (const line of wrap(label+': '+value,516,11)) {text(line,left,y,11);y-=15;}
    }
    y-=12;rule(y);
    const labels=['Stock #','Material','Qty','Unit price','Amount'];
    [48,162,366,410,500].forEach((x,i)=>text(labels[i],x,y-6,10,bold));
    y-=28;rule(y);
  };
  const next = () => {footer();page=pdf.addPage([612,792]);heading();};
  heading();
  for (const line of receipt.payload.lines) {
    const stocks=wrap(line.stock,104), names=wrap(line.description,186);
    const height=Math.max(stocks.length,names.length)*13+14;
    if (y-height<80) next();
    stocks.forEach((s,i)=>text(s,48,y-6-i*13));
    names.forEach((s,i)=>text(s,162,y-6-i*13));
    for (const [value,end] of [[String(line.quantity),390],[money(line.unitPriceCents),480],[money(line.totalCents),564]] as const)
      text(value,end-regular.widthOfTextAtSize(value,10),y-6);
    y-=height;rule(y);
  }
  if (y < (receipt.payload.signature || receipt.payload.profileSignature ? 215 : 115)) next();
  y-=20;const total='Total: '+money(receipt.payload.totalCents);
  text(total,right-bold.widthOfTextAtSize(total,14),y,14,bold);
  if (receipt.payload.noCharge) text('No charge',left,y,12,bold);
  if (receipt.payload.profileSignature) {
    const image = await pdf.embedPng(receipt.payload.profileSignature);
    const size = image.scaleToFit(256,72);
    page.drawImage(image,{x:left,y:y-96,...size});
    text('Installer signature on file',left,y-100,10,bold);
  } else if (receipt.payload.signature) {
    const point = ([x,dy]:number[]) => ({x:left+x*0.4, y:y-24-dy*0.4});
    for (const stroke of receipt.payload.signature) {
      for (let i=1; i<stroke.length; i++) {
        page.drawLine({start:point(stroke[i-1]), end:point(stroke[i]), thickness:1.2});
      }
    }
    text('Installer signature',left,y-100,10,bold);
  }
  footer();
  return pdf.save();
}
