'use strict';
const readBody=async req=>{let body='';for await(const c of req){body+=c;if(body.length>12000)throw Error('Requisição muito grande')}return JSON.parse(body)};
const str=(v,n=120)=>typeof v==='string'?v.trim().slice(0,n):'';
const id=v=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<=0)throw Error('Identificador inválido');return n};
const names={clients:'flow_clients',units:'flow_client_units',services:'flow_client_services',destinations:'flow_client_destinations',panels:'flow_signage_profiles'};
async function handle(req,res,{pool,auth,send}){
if(!(await auth(req)))return send(res,401,{error:'Não autorizado'});
try{
if(req.method==='GET'){
const mediaPanel=new URL(req.url,'http://localhost').searchParams.get('media_panel');if(mediaPanel){const panelId=id(mediaPanel);const q=await pool.query('SELECT m.video_url,m.enabled FROM flow_signage_media m JOIN flow_signage_profiles p ON p.id=m.panel_id WHERE p.id=$1',[panelId]);return send(res,200,{media:q.rows[0]||{video_url:'',enabled:false}})}
const panelParam=new URL(req.url,'http://localhost').searchParams.get('panel');if(panelParam){const panelId=id(panelParam);const links=await pool.query('SELECT service_id FROM flow_panel_service_links WHERE panel_id=$1',[panelId]);return send(res,200,{serviceIds:links.rows.map(x=>Number(x.service_id))})}
const client=req.url.includes('?')?new URL(req.url,'http://localhost').searchParams.get('client'):null;
const clientId=client?id(client):null;
const c=await pool.query(`SELECT c.id,c.name,c.segment,c.active,
(SELECT COUNT(*)::int FROM flow_client_units u WHERE u.client_id=c.id AND u.active=true) AS units_count,
(SELECT COALESCE(json_agg(json_build_object('id',a.id,'email',a.email,'name',a.display_name,'units',COALESCE((SELECT json_agg(json_build_object('id',au.unit_id,'name',un.name) ORDER BY un.name) FROM flow_user_units au JOIN flow_client_units un ON un.id=au.unit_id AND un.client_id=c.id WHERE au.user_id=a.id),'[]'::json))) ,'[]'::json)
 FROM flow_users a WHERE a.client_id=c.id AND a.role='admin' AND a.active=true) AS administrators
FROM flow_clients c ORDER BY c.id`);
if(!clientId)return send(res,200,{clients:c.rows,units:[],services:[],destinations:[],panels:[]});
const found=c.rows.some(x=>Number(x.id)===clientId);if(!found)return send(res,404,{error:'Cliente não encontrado'});
const [units,services,destinations,panels]=await Promise.all([
pool.query('SELECT id,client_id,name,active FROM flow_client_units WHERE client_id=$1 ORDER BY id',[clientId]),
pool.query('SELECT id,unit_id,name,priority_enabled,active FROM flow_client_services WHERE client_id=$1 ORDER BY id',[clientId]),
pool.query('SELECT id,unit_id,name,destination_type,active FROM flow_client_destinations WHERE client_id=$1 ORDER BY id',[clientId]),
pool.query('SELECT id,unit_id,name,theme,notice,messages,active,public_key FROM flow_signage_profiles WHERE client_id=$1 ORDER BY id',[clientId])]);
return send(res,200,{clients:c.rows,units:units.rows,services:services.rows,destinations:destinations.rows,panels:panels.rows})}
if(req.method!=='POST')return send(res,405,{error:'Método não permitido'});
const a=await readBody(req);if(['client','client_update'].includes(a.type))return send(res,403,{error:'Cadastre e atualize instituições no Portal AnnA One. O Flow recebe o vínculo central.'});let result;
switch(a.type){
case 'client_update': {
 const client=id(a.clientId),name=str(a.name,160).replace(/\\s+/g,' '),segment=str(a.segment,32);
 if(name.length<2||!['educacao','saude','empresa','publico','outro'].includes(segment))throw Error('Nome ou segmento inválido');
 const db=await pool.connect();
 try{
  await db.query('BEGIN');
  const old=await db.query('SELECT id,name,segment FROM flow_clients WHERE id=$1 FOR UPDATE',[client]);
  if(!old.rowCount){await db.query('ROLLBACK');return send(res,404,{error:'Cliente não encontrado'})}
  const updated=await db.query('UPDATE flow_clients SET name=$1,segment=$2 WHERE id=$3 RETURNING id,name,segment,active',[name,segment,client]);
  await db.query('INSERT INTO flow_admin_audit(action,client_id,details) VALUES($1,$2,$3::jsonb)',
   ['client_update',client,JSON.stringify({before:{name:old.rows[0].name,segment:old.rows[0].segment},after:{name,segment}})]);
  await db.query('COMMIT');return send(res,200,{updated:updated.rows[0]})
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
}
case 'client': {const name=str(a.name,160),segment=str(a.segment,32);if(!name||!['educacao','saude','empresa','publico','outro'].includes(segment))throw Error('Nome ou segmento inválido');result=await pool.query('INSERT INTO flow_clients(name,segment) VALUES($1,$2) RETURNING id,name,segment',[name,segment]);break}
case 'unit': {const name=str(a.name),client=id(a.clientId);if(!name)throw Error('Informe a unidade');result=await pool.query('INSERT INTO flow_client_units(client_id,name) VALUES($1,$2) RETURNING id,name',[client,name]);break}
case 'service': {const name=str(a.name,100),client=id(a.clientId),unit=id(a.unitId);if(!name)throw Error('Informe o serviço');result=await pool.query('INSERT INTO flow_client_services(client_id,unit_id,name) VALUES($1,$2,$3) RETURNING id,name',[client,unit,name]);break}
case 'destination': {const name=str(a.name,100),client=id(a.clientId),unit=id(a.unitId),kind=str(a.kind,24);if(!name||!['guiche','sala','consultorio','setor','outro'].includes(kind))throw Error('Destino inválido');result=await pool.query('INSERT INTO flow_client_destinations(client_id,unit_id,name,destination_type) VALUES($1,$2,$3,$4) RETURNING id,name',[client,unit,name,kind]);break}
case 'media': {const panel=id(a.panelId),client=id(a.clientId),enabled=a.enabled===true,video=str(a.videoUrl,1200);if(enabled){let u;try{u=new URL(video)}catch{throw Error('URL de vídeo inválida')}if(u.protocol!=='https:'||!/^\/(?!\/)/.test(u.pathname)||!(u.pathname.toLowerCase().endsWith('.mp4')||u.pathname.toLowerCase().endsWith('.webm')))throw Error('Use URL HTTPS direta de MP4 ou WebM')}const found=await pool.query('SELECT id FROM flow_signage_profiles WHERE id=$1 AND client_id=$2',[panel,client]);if(!found.rowCount)return send(res,404,{error:'Painel não encontrado'});await pool.query('INSERT INTO flow_signage_media(panel_id,video_url,enabled) VALUES($1,$2,$3) ON CONFLICT(panel_id) DO UPDATE SET video_url=EXCLUDED.video_url,enabled=EXCLUDED.enabled,updated_at=now()',[panel,video,enabled]);return send(res,200,{saved:true})}
case 'communication': {const panel=id(a.panelId),client=id(a.clientId),notice=str(a.notice,180);const messages=Array.isArray(a.messages)?a.messages.filter(x=>typeof x==='string').map(x=>x.trim().slice(0,220)).filter(Boolean).slice(0,15):[];const q=await pool.query('UPDATE flow_signage_profiles SET notice=$1,messages=$2::jsonb WHERE id=$3 AND client_id=$4 RETURNING id,name,notice,messages',[notice,JSON.stringify(messages),panel,client]);if(!q.rowCount)return send(res,404,{error:'Painel não encontrado'});return send(res,200,{saved:true,profile:q.rows[0]})}
case 'panel_services': {const panel=id(a.panelId),client=id(a.clientId);const ids=Array.isArray(a.serviceIds)?[...new Set(a.serviceIds.map(id))]:[];if(ids.length>60)throw Error('Excesso de serviços');const db=await pool.connect();try{await db.query('BEGIN');const found=await db.query('SELECT id,unit_id FROM flow_signage_profiles WHERE id=$1 AND client_id=$2 FOR UPDATE',[panel,client]);if(!found.rowCount)throw Error('Painel não encontrado');const unit=found.rows[0].unit_id;const allowed=await db.query('SELECT id FROM flow_client_services WHERE unit_id=$1 AND active=true',[unit]);const valid=new Set(allowed.rows.map(x=>Number(x.id)));if(ids.some(x=>!valid.has(x)))throw Error('Serviço de outra unidade');await db.query('DELETE FROM flow_panel_service_links WHERE panel_id=$1',[panel]);for(const sid of ids)await db.query('INSERT INTO flow_panel_service_links(panel_id,service_id) VALUES($1,$2)',[panel,sid]);await db.query('COMMIT');return send(res,200,{saved:true})}catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}}
case 'panel': {const name=str(a.name,100),client=id(a.clientId),unit=id(a.unitId),theme=str(a.theme,24);if(!name||!['escuro','claro','acolhedor','azul','verde','vinho','roxo'].includes(theme))throw Error('Painel inválido');result=await pool.query('INSERT INTO flow_signage_profiles(client_id,unit_id,name,theme) VALUES($1,$2,$3,$4) RETURNING id,name',[client,unit,name,theme]);break}
default:throw Error('Operação não permitida')}
return send(res,201,{created:result.rows[0]})}
catch(e){const status=e.code==='23503'?400:e.code==='23505'?409:400;return send(res,status,{error:e.code==='23503'?'Unidade ou cliente inválido':e.code==='23505'?'Cadastro duplicado':e.message||'Falha na operação'})}
}
module.exports=handle;
