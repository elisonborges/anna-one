// Display only: routing identifiers and manifest/API values stay unchanged.
export const portalDate=value=>typeof value==='string'?value.replace(/^(\d{4})-(\d{2})-(\d{2})$/,'$3/$2/$1'):value??'—';
export const portalMonth=value=>typeof value==='string'&&/^\d{4}-\d{2}/.test(value)?value.slice(5,7)+'/'+value.slice(0,4):'Não informada';
export const portalTimestamp=value=>value?new Date(value).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'}):'—';
export function portalScopeLabel(g,index=0){
 const names=[g.company_name,g.party_name].filter(x=>typeof x==='string'&&x.trim());
 return names.length?names.join(' / '):'Concessão '+(index+1);
}
