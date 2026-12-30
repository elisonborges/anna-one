import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {CatalogError} from './catalog.mjs';
const fail=(s,m)=>{throw new CatalogError(s,m)},id=v=>{if(!isUuid(v))fail(400,'Identificador inválido');return v.toLowerCase()};
export async function attendance(sql,s,url,p=null,professional=false){
 const unit=professional?s.unitId:id(p?p.unitId:url.searchParams.get('unitId')),entry=id(p?p.id:url.searchParams.get('id'));
 let action='read',revision=0,service=null,line='',reason='',expected=null,expectedDuration=null;
 if(p){
  if(typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!(professional?['id','action','revision','serviceId','line','reason','expectedPrice','expectedDuration']:['unitId','id','action','revision','serviceId','line','reason','expectedPrice','expectedDuration']).includes(k)))fail(400,'Campos inválidos');
  action=p.action;revision=p.revision;reason=p.reason??'';line=p.line??'';expected=p.expectedPrice??null;expectedDuration=p.expectedDuration??null;
  if(!['open','add','remove','close'].includes(action)||!Number.isInteger(revision)||revision<0||revision>=100||typeof reason!=='string'||reason.trim().length>200||typeof line!=='string'||line.length>32)fail(400,'Confira a operação');
  if(action==='add'){service=id(p.serviceId);if(!Number.isInteger(expected)||expected<0||expected>100000000||!Number.isInteger(expectedDuration)||expectedDuration<1||expectedDuration>480||reason.trim().length<2)fail(400,'Confirme o serviço e valor com o cliente');}
  if(action==='remove'&&(!/^(planned|extra)-[0-9]+$/.test(line)||reason.trim().length<2))fail(400,'Informe a justificativa');
 }
 try{
  const [,r]=await sql.transaction([sql`SELECT set_config('anna_barber.organization_id',${s.organizationId},true)`,sql`SELECT anna_barber.attendance_tab(${s.organizationId}::uuid,${unit}::uuid,${entry}::uuid,${id(s.subject)}::uuid,${professional?s.professionalId:null}::uuid,${action},${revision}::integer,${service}::uuid,${line},${reason.trim()},${expected}::integer,${expectedDuration}::integer) AS tab`]);return r[0].tab;
 }catch(e){if(e.code==='42501')fail(403,'Ficha indisponível para este perfil ou atendimento');if(['23503','23505','23514','40001'].includes(e.code))fail(409,'Confira a ficha atualizada, o valor combinado e o tempo reservado. Se houver conflito com outro horário, o adicional não será incluído agora.');throw e;}
}
