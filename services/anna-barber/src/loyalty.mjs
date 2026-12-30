import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {CatalogError} from './catalog.mjs';
const fail=(status,msg)=>{throw new CatalogError(status,msg)},id=v=>{if(!isUuid(v))fail(400,'Identificador inválido.');return v.toLowerCase()};
const hash=async v=>{if(typeof v!=='string'||!/^[0-9a-f]{64}$/.test(v))fail(404,'Cartão inválido ou indisponível.');return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),b=>b.toString(16).padStart(2,'0')).join('')};
const scope=(sql,org)=>sql`SELECT set_config('anna_barber.organization_id',${org},true)`;
function keys(p,allowed){if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!allowed.includes(k)))fail(400,'Dados inválidos.')}
async function card(sql,org,unit,p,actor=null){
 const action=p.action;keys(p,actor?['unitId','action','token','entryId','goal','benefit','consent']:['action','token']);
 if(!(actor?['issue','stamp','read','revoke']:['read','revoke']).includes(action))fail(400,'Ação inválida.');
 const write=['issue','stamp'].includes(action),issue=action==='issue';
 if(write&&p.consent!==true)fail(400,'Confirme que o cliente solicitou a participação.');
 if(issue&&(!Number.isInteger(p.goal)||p.goal<2||p.goal>50||typeof p.benefit!=='string'||p.benefit.trim().length<2||p.benefit.trim().length>120))fail(400,'Confira a meta e o benefício.');
 const h=await hash(p.token),entry=write?id(p.entryId):null;
 try{const [,r]=await sql.transaction([scope(sql,org),sql`SELECT anna_barber.loyalty_card(${org}::uuid,${unit}::uuid,${h},${crypto.randomUUID()}::uuid,${entry}::uuid,${actor}::uuid,${action},${issue?p.goal:null}::integer,${issue?p.benefit.trim():null}::text) AS card`]);if(!r[0]?.card)fail(404,'Cartão inválido, expirado ou revogado.');return r[0].card;}
 catch(e){if(['40001','23505','23514','23503'].includes(e.code))fail(409,'Atendimento não elegível ou já registrado em outro cartão.');throw e}
}
export async function adminLoyalty(sql,s,p){return card(sql,s.organizationId,id(p?.unitId),p,s.subject)}
export async function publicLoyalty(sql,org,slug,p){const [,rows]=await sql.transaction([scope(sql,org),sql`SELECT id FROM anna_barber.units WHERE organization_id=${org}::uuid AND slug=${slug}`]);if(!rows.length)fail(404,'Cartão indisponível.');return card(sql,org,rows[0].id,p)}
