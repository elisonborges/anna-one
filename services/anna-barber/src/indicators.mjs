import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {civilDate} from '../../../shared/commercial-core/calendar.mjs';
import {CatalogError} from './catalog.mjs';
const fail=(s,m)=>{throw new CatalogError(s,m)},id=v=>{if(!isUuid(v))fail(400,'Identificador inválido');return v.toLowerCase()};
export async function indicators(sql,s,url){
 const unit=id(url.searchParams.get('unitId')),pro=url.searchParams.get('professionalId')?id(url.searchParams.get('professionalId')):null;
 let from,to;try{from=civilDate(url.searchParams.get('from'));to=civilDate(url.searchParams.get('to'));}catch{fail(400,'Confira as datas');}
 const diff=(Date.parse(to)-Date.parse(from))/86400000;if(diff<0||diff>30)fail(400,'Selecione um período de até 31 dias');
 try{const [,r]=await sql.transaction([sql`SELECT set_config('anna_barber.organization_id',${s.organizationId},true)`,sql`SELECT anna_barber.indicators(${s.organizationId}::uuid,${unit}::uuid,${from}::date,${to}::date,${pro}::uuid) AS report`]);return r[0].report;}catch(e){if(e.code==='42501')fail(404,'Estabelecimento ou profissional indisponível');if(e.code==='23514')fail(400,'Período inválido');throw e}
}
