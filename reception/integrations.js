import {AccessError,uuid} from './authority.js';
export const flowCategories=Object.freeze(['orientacao_secretaria','atendimento_institucional','apoio_operacional']);
export const displayTemplates=Object.freeze(['recep_aguarde','recep_secretaria','recep_documentos','recep_orientacoes']);
export const unitOk=x=>typeof x==='string'&&/^[1-9]\d{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
export const only=(body,keys)=>!!body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).every(k=>keys.includes(k));
const fail=(status,msg)=>{throw new AccessError(status,msg)};
export function normalizedWindow(a,b,now=Date.now()){
 const check=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(s)&&Number.isFinite(Date.parse(s));
 if(!check(a)||!check(b))return null;const st=Date.parse(a),end=Date.parse(b);if(end<=now||end<=st||end-st>86400000||st>now+31*86400000)return null;return [new Date(st).toISOString(),new Date(end).toISOString()];
}
export function createBridge({central,flow,display}){
 const query=async(pool,sql,args)=>{if(!pool)fail(503,'Integração temporariamente indisponível');try{return (await pool.query(sql,args)).rows}catch{fail(503,'Integração temporariamente indisponível')}};
 const val=async(fn,args)=>{const placeholders=args.map((_,i)=>'$'+(i+1)).join(',');return (await query(central,'SELECT reception_bridge.'+fn+'('+placeholders+') AS result',args))[0]?.result};
 const result=x=>{if(x===null||x===false||x===undefined)fail(409,'Operação não autorizada, integração desativada ou registro alterado. Atualize a consulta.');return x};
 return {
 async management(actor,org){return result(await val('management',[actor,org]))},
 async policy(actor,org,p){if(!only(p,['kind','enabled','revision'])||!['flow','display'].includes(p.kind)||typeof p.enabled!=='boolean'||!/^\d{1,16}$/.test(String(p.revision)))fail(400,'Configuração inválida');return result(await val('set_policy',[actor,org,p.kind,p.enabled,String(p.revision)]))},
 async flowTargets(org,actor=null,master=false,receiver=false){const rows=await query(flow,'SELECT * FROM reception_projection.targets($1::uuid,$2::uuid,$3::boolean,$4::boolean)',[org,actor,master,receiver]);return rows.map(x=>{if(!unitOk(x.unit_id)||typeof x.unit_name!=='string')fail(503,'Escopo Flow inválido');return {id:x.unit_id,name:x.unit_name}})},
 async displayTargets(org){const rows=await query(display,'SELECT * FROM reception_projection.targets($1::uuid)',[org]);return rows.map(x=>{if(!uuid(x.channel_id)||!uuid(x.screen_id)||typeof x.channel_name!=='string'||typeof x.screen_name!=='string')fail(503,'Escopo Display inválido');return x})},
 async flowContext(actor){const rows=await query(central,'SELECT * FROM reception_bridge.flow_context($1::uuid)',[actor]);return rows.filter(x=>uuid(x.organization_id)&&['master','institution_admin'].includes(x.role)&&typeof x.organization_name==='string').map(x=>({id:x.organization_id,name:x.organization_name,role:x.role}))},
 async send(actor,org,body){if(!only(body,['id','unit_id','category'])||!uuid(body.id)||!unitOk(body.unit_id)||!flowCategories.includes(body.category))fail(400,'Encaminhamento inválido. Somente modelos fixos são aceitos.');if(!(await this.flowTargets(org)).some(x=>x.id===body.unit_id))fail(403,'Unidade Flow indisponível ou fora da organização');return result(await val('send_flow',[actor,org,body.id,body.unit_id,body.category]))},
 async cancel(actor,org,body){if(!only(body,['id'])||!uuid(body.id))fail(400,'Encaminhamento inválido');return result(await val('flow_transition',[actor,org,null,body.id,'cancelled']))},
 async inbox(actor,org,unit){return result(await val('flow_inbox',[actor,org,unit]))},
 async transition(actor,org,unit,body){if(!only(body,['id','action'])||!uuid(body.id)||!['received','completed'].includes(body.action))fail(400,'Ação inválida');return result(await val('flow_transition',[actor,org,unit,body.id,body.action]))},
 async publish(actor,org,body){if(!only(body,['id','channel_id','screen_id','template','starts_at','ends_at','confirmed'])||!uuid(body.id)||!uuid(body.channel_id)||!uuid(body.screen_id)||!displayTemplates.includes(body.template)||body.confirmed!==true)fail(400,'Aviso inválido. Somente modelos fixos são aceitos.');const times=normalizedWindow(body.starts_at,body.ends_at);if(!times)fail(400,'Revise as datas: vigência máxima de 24 horas e início em até 31 dias.');if(!(await this.displayTargets(org)).some(x=>x.channel_id===body.channel_id&&x.screen_id===body.screen_id))fail(403,'Tela não vinculada à organização ou revogada');return result(await val('publish_display',[actor,org,body.id,body.channel_id,body.screen_id,body.template,...times]))},
 async revoke(actor,org,body){if(!only(body,['id'])||!uuid(body.id))fail(400,'Aviso inválido');return result(await val('revoke_display',[actor,org,body.id]))}
 };
}
