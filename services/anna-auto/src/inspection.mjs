import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail} from './model.mjs';
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
export const AREAS=['front','rear','left','right','glass','wheels','interior'];
export const ACCESSORIES=['keys','spare','jack','tools','personal'];
const conditions=['ok','damage','not_checked'],accessories=['present','absent','not_checked'],fuel=['empty','quarter','half','three_quarters','full','unknown'];
// Accept only bounded JPEGs re-encoded by the client. Reject metadata segments other than JFIF APP0.
export function safeJpeg(s){
 if(typeof s!=='string'||s.length<32||s.length>16000||!/^[A-Za-z0-9+/]+={0,2}$/.test(s)||s.length%4!==0)return false;
 let a;try{a=Uint8Array.from(atob(s),c=>c.charCodeAt(0));if(btoa(String.fromCharCode(...a))!==s)return false}catch{return false}
 if(a[0]!==255||a[1]!==216||a.at(-2)!==255||a.at(-1)!==217)return false;
 let pos=2,frame=false;
 while(pos<a.length-2){
  if(a[pos++]!==255)return false;while(a[pos]===255)pos++;const marker=a[pos++];
  if(marker===217||marker===216||marker===0||marker===1||marker>=208&&marker<=215)return false;
  if(pos+2>a.length)return false;const len=a[pos]*256+a[pos+1];if(len<2||pos+len>a.length-2)return false;
  if(marker===224){if(len!==16||String.fromCharCode(...a.subarray(pos+2,pos+7))!=='JFIF\0')return false}
  else if(marker>=225&&marker<=239||marker===254)return false;
  if(marker===192){if(frame||len<8)return false;const h=a[pos+3]*256+a[pos+4],w=a[pos+5]*256+a[pos+6];if(!(w>=1&&h>=1&&w<=480&&h<=480)||a[pos+2]!==8)return false;frame=true}
  else if(marker===218){if(!frame||pos+len>=a.length-2)return false;for(let j=pos+len;j<a.length;j++){if(a[j]!==255)continue;const next=a[++j];if(next===0||next>=208&&next<=215)continue;if(next===217)return j===a.length-1;return false}return false} 
  else if(![224,219,196,221].includes(marker))return false;
  pos+=len;
 }
 return false;
}
function validate(p){
 if(!exact(p,'document,id,images,intakeId,odometer,phase,unitId')||!isUuid(p.id)||!isUuid(p.unitId)||!isUuid(p.intakeId)||!['receipt','delivery'].includes(p.phase)||!int(p.odometer,0,3000000))fail(400,'Confira entrada, etapa e quilometragem.');
 const d=p.document;
 if(!exact(d,'accessories,areas,confirmed,fuel,photoConsent,pickupConfirmed')||d.confirmed!==true||d.pickupConfirmed!==(p.phase==='delivery')||!fuel.includes(d.fuel)||typeof d.photoConsent!=='boolean'||!exact(d.areas,[...AREAS].sort().join(','))||!AREAS.every(k=>conditions.includes(d.areas[k]))||!exact(d.accessories,[...ACCESSORIES].sort().join(','))||!ACCESSORIES.every(k=>accessories.includes(d.accessories[k])))fail(400,'Confira as condições, acessórios e confirmação da vistoria.');
 if(!Array.isArray(p.images)||p.images.length>2||d.photoConsent!==(p.images.length>0)||p.images.some(x=>!safeJpeg(x)))fail(400,'Use até duas imagens JPEG fictícias reduzidas e confirme a autorização.');
 return p;
}
export async function listInspections(sql,s,u){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');const o=s.organizationId;
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT id,intake_id AS "intakeId",phase,odometer,document,jsonb_array_length(images) AS "imageCount",created_at AS "createdAt" FROM anna_auto.pilot_inspections WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY created_at,id LIMIT 401`]);
 if(r.length>400)fail(409,'Limite de vistorias atingido.');return r;
}
export async function inspectionDetail(sql,s,u,id){
 if(!isUuid(u)||!isUuid(id))fail(400,'Selecione vistoria.');const o=s.organizationId;
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT g.id,g.images FROM anna_auto.pilot_inspections g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.id=${id}::uuid AND NOT u.public_enabled`]);
 if(r.length!==1)fail(404,'Vistoria não disponível.');return r[0];
}
export async function recordInspection(sql,s,raw){
 const p=validate(raw),o=s.organizationId,u=p.unitId,i=p.intakeId,id=p.id,doc=JSON.stringify(p.document),imgs=JSON.stringify(p.images);
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`INSERT INTO anna_auto.pilot_inspections(organization_id,unit_id,intake_id,id,phase,odometer,document,images,created_by)
 SELECT ${o}::uuid,${u}::uuid,${i}::uuid,${id}::uuid,${p.phase},${p.odometer},${doc}::jsonb,${imgs}::jsonb,${s.subject}::uuid FROM anna_auto.units u JOIN anna_auto.pilot_intakes i ON i.organization_id=u.organization_id AND i.unit_id=u.id WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND u.active AND NOT u.public_enabled AND i.id=${i}::uuid
 AND ((${p.phase}='receipt' AND i.odometer=${p.odometer} AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events e WHERE e.organization_id=i.organization_id AND e.unit_id=i.unit_id AND e.intake_id=i.id))
 OR (${p.phase}='delivery' AND ${p.odometer}>=i.odometer AND (NOT i.inspection_required OR EXISTS(SELECT 1 FROM anna_auto.pilot_inspections g WHERE g.organization_id=i.organization_id AND g.unit_id=i.unit_id AND g.intake_id=i.id AND g.phase='receipt')) AND (SELECT e.snapshot->'order'->>'status' FROM anna_auto.pilot_workshop_events e WHERE e.organization_id=i.organization_id AND e.unit_id=i.unit_id AND e.intake_id=i.id ORDER BY e.revision DESC LIMIT 1)='ready'))
 AND (SELECT count(*) FROM anna_auto.pilot_inspections WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<400
 AND COALESCE((SELECT sum(octet_length(images::text)) FROM anna_auto.pilot_inspections WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid),0)+octet_length(${imgs}::jsonb::text)<=600000
 ON CONFLICT DO NOTHING RETURNING id`,
 sql`SELECT id,(intake_id=${i}::uuid AND phase=${p.phase} AND odometer=${p.odometer} AND document=${doc}::jsonb AND images=${imgs}::jsonb) same FROM anna_auto.pilot_inspections WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(r.length!==1||r[0].same!==true)fail(409,'Etapa indisponível, vistoria já registrada, km divergente ou limite de imagens. Confira o atendimento.');return {saved:true,id,replayed:!w.length};
}
