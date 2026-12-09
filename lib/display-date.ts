// Display only: database dates and calendar comparisons remain ISO.
const easternDate = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'2-digit',day:'2-digit',year:'numeric'});
const easternTime = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
function timestamp(raw:string){if(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw))return null;const d=new Date(raw);return Number.isNaN(d.getTime())?null:d}
export function formDate(value:unknown){const raw=String(value??'');const d=timestamp(raw);return d?easternDate.format(d):displayDate(raw)}
export function formDateTime(value:unknown){const raw=String(value??'');const d=timestamp(raw);return d?easternDate.format(d)+' '+easternTime.format(d):displayDate(raw)}
export function displayDate(value:unknown){return String(value??'').replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g,'$2/$3/$1');}

export function displayBonusDate(value:unknown){const raw=String(value??'');if(!/^\d{4}-\d{2}-\d{2}$/.test(raw))return raw;const date=new Date(raw+'T12:00:00Z');if(Number.isNaN(date.getTime()))return raw;return new Intl.DateTimeFormat('en-US',{month:'long',timeZone:'UTC'}).format(date)+' '+raw.slice(8)+' '+raw.slice(0,4);}
