import {createHash} from 'node:crypto';
import {ApiError} from '@/lib/access';

export function historicalReceiptId(orderNumber: string) {
  const hex=createHash('sha256').update('TPA-material-source-order-'+orderNumber).digest('hex');
  return hex.slice(0,8)+'-'+hex.slice(8,12)+'-4'+hex.slice(13,16)+'-a'+hex.slice(17,20)+'-'+hex.slice(20,32);
}

export function easternReceiptTime(value: string) {
  const parts=value.split(/[-T:]/).map(Number);
  const [year,month,day,hour,minute,second=0]=parts;
  const target=Date.UTC(year,month-1,day,hour,minute,second);
  let timestamp=target;
  const formatter=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  for(let attempt=0;attempt<3;attempt++){
    const fields=Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map(part=>[part.type,part.value]));
    const local=Date.UTC(Number(fields.year),Number(fields.month)-1,Number(fields.day),Number(fields.hour),Number(fields.minute),Number(fields.second));
    if(local===target)return new Date(timestamp).toISOString();
    timestamp+=target-local;
  }
  throw new ApiError(400,'Choose a valid original receipt date and time.');
}
