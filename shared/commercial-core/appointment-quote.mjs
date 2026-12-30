// Shared, side-effect-free commercial primitives; amounts are integer centavos.
export const isIdentifier = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value);
export const isUuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function cents(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 100_000_000) throw new RangeError('Valor inválido');
  return value;
}
export function minutes(value) {
  if (!Number.isInteger(value) || value < 1 || value > 480) throw new RangeError('Duração inválida');
  return value;
}
export function clockMinutes(value) {
  if (typeof value !== 'string' || !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)) throw new RangeError('Horário inválido');
  const [h,m]=value.split(':').map(Number); return h*60+m;
}
export function clockLabel(value) {
  if (!Number.isInteger(value) || value<0 || value>1440) throw new RangeError('Horário fora do dia');
  return `${String(Math.floor(value/60)).padStart(2,'0')}:${String(value%60).padStart(2,'0')}`;
}
export function quoteAppointment({catalog,selected,start,bufferMinutes=0,jornada}) {
  if (!Array.isArray(catalog) || !Array.isArray(selected) || selected.length<1 || selected.length>10 || selected.some(id=>!isIdentifier(id)) || new Set(selected).size!==selected.length) throw new RangeError('Selecione serviços distintos');
  if (!Number.isInteger(bufferMinutes) || bufferMinutes<0 || bufferMinutes>120) throw new RangeError('Intervalo inválido');
  const byId=new Map();for(const item of catalog){if(!isIdentifier(item?.id)||byId.has(item.id))throw new RangeError('Catálogo inválido');byId.set(item.id,item);}
  const items=selected.map(id=>{const item=byId.get(id);if(!item||item.enabled!==true)throw new RangeError('Serviço indisponível');return {id,title:item.title,priceCents:cents(item.priceCents),minutes:minutes(item.minutes)};});
  const duration=items.reduce((a,x)=>a+x.minutes,0),totalCents=cents(items.reduce((a,x)=>a+x.priceCents,0));if(duration>480)throw new RangeError('Duração total excedida');
  const from=clockMinutes(start),end=from+duration,blockedUntil=end+bufferMinutes;
  let available=blockedUntil<=1440;
  if(jornada){const open=clockMinutes(jornada.open),close=jornada.close==='24:00'?1440:clockMinutes(jornada.close);if(open>=close)throw new RangeError('Jornada inválida');available=available&&from>=open&&blockedUntil<=close;}
  return Object.freeze({items:Object.freeze(items.map(Object.freeze)),totalCents,durationMinutes:duration,bufferMinutes,start,estimatedEnd:end<=1440?clockLabel(end):null,blockedUntil:blockedUntil<=1440?clockLabel(blockedUntil):null,available});
}
