const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const num=x=>Number(x||0);
const pct=(n,d)=>d>0?Math.round(n/d*10000)/100:null;
export function validateQualityPolicy(b){
 if(!b||typeof b.enabled!=='boolean')fail('Configuração inválida.');
 const threshold=x=>{if(x===null)return null;if(typeof x!=='number'||!Number.isFinite(x)||x<0||x>100||Math.abs(x*100-Math.round(x*100))>1e-6)fail('Informe um percentual entre 0 e 100, com até duas casas.');return x;};
 const days=b.max_pending_days;
 if(days!==null&&(!Number.isInteger(days)||days<1||days>365))fail('Prazo de alerta entre 1 e 365 dias.');
 const policy={enabled:b.enabled,max_reject_pct:threshold(b.max_reject_pct),max_rework_pct:threshold(b.max_rework_pct),max_pending_days:days};
 if(policy.enabled&&Object.values(policy).slice(1).every(x=>x===null))fail('Defina ao menos um limite para ativar os alertas.');
 return policy;
}
export function qualityMetrics(row){
 const classified=num(row.classified),first=num(row.first_approved),rejected=num(row.first_rejected),requested=num(row.rework_requested),recovered=num(row.rework_recovered),reworkRejected=num(row.rework_rejected),outstanding=num(row.rework_open);
 const calc={gross:num(row.gross),classified,first_approved:first,first_rejected:rejected,rework_requested:requested,rework_recovered:recovered,rework_rejected:reworkRejected,rework_open:outstanding,
  final_approved:first+recovered,final_rejected:rejected+reworkRejected,first_pass_pct:pct(first,classified),final_yield_pct:pct(first+recovered,classified),reject_pct:pct(rejected+reworkRejected,classified),rework_pct:pct(requested,classified),
  awaiting_qty:num(row.awaiting_qty),pending_qty:num(row.pending_qty),rejected_entries_qty:num(row.rejected_entries_qty),unclassified_qty:num(row.unclassified_qty),
  waiting_inspection:num(row.waiting_inspection),waiting_approval:num(row.waiting_approval),waiting_rework:num(row.waiting_rework),old_inspection:num(row.old_inspection),old_approval:num(row.old_approval),old_rework:num(row.old_rework),integrity_issues:num(row.integrity_issues)};
 const policy={enabled:row.enabled===true,max_reject_pct:row.max_reject_pct===null||row.max_reject_pct===undefined?null:Number(row.max_reject_pct),max_rework_pct:row.max_rework_pct===null||row.max_rework_pct===undefined?null:Number(row.max_rework_pct),max_pending_days:row.max_pending_days??null};
 const alerts=[];
 if(calc.integrity_issues>0)alerts.push({code:'integrity',message:'Classificação ou saldo incompatível. Revise os registros.',count:calc.integrity_issues});
 if(policy.enabled){
  if(row.quality_enabled&&classified>0&&policy.max_reject_pct!==null&&(calc.final_rejected/classified*100)>policy.max_reject_pct)alerts.push({code:'reject',message:'Taxa de rejeição final acima do limite.',value:calc.reject_pct,limit:policy.max_reject_pct});
  if(row.quality_enabled&&classified>0&&policy.max_rework_pct!==null&&(requested/classified*100)>policy.max_rework_pct)alerts.push({code:'rework',message:'Taxa de retrabalho acima do limite.',value:calc.rework_pct,limit:policy.max_rework_pct});
  if(policy.max_pending_days!==null){
   for(const [key,count,label] of [['inspection',calc.old_inspection,'Conferências'],['approval',calc.old_approval,'Aprovações'],['rework_age',calc.old_rework,'Retrabalhos']])if(count>0)alerts.push({code:key,message:label+' além do prazo de alerta.',count,limit:policy.max_pending_days});
  }
 }
 return {metrics:calc,policy,alerts,quality_enabled:row.quality_enabled===true};
}
export function qualityRange(today,days){
 if(![7,30,90].includes(days))fail('Selecione 7, 30 ou 90 dias.');
 const base=new Date(today+'T00:00:00Z');base.setUTCDate(base.getUTCDate()-days+1);return {start:base.toISOString().slice(0,10),end:today,days};
}
export async function productionQualitySummaries({sql,org,subject,role,projectId=null,days=30,today}){
 const range=qualityRange(today,days);
 const rows=await sql`WITH scope AS (
   SELECT p.id,s.quality_enabled,s.unit,COALESCE(q.enabled,false) AS enabled,q.max_reject_pct,q.max_rework_pct,q.max_pending_days
   FROM teamhub.projects p JOIN teamhub.production_settings s ON s.project_id=p.id AND s.organization_id=p.organization_id
   LEFT JOIN teamhub.production_quality_policy q ON q.project_id=p.id AND q.organization_id=p.organization_id
   WHERE p.organization_id=${org} AND p.archived_at IS NULL AND (${role==='admin'} OR p.manager_subject=${subject})
    AND (${projectId}::uuid IS NULL OR p.id=${projectId})
   ORDER BY s.due_date,p.created_at DESC LIMIT 200
 ), rw AS(
   SELECT r.entry_id,r.project_id,SUM(r.approved) AS recovered,SUM(r.rejected) AS rejected
   FROM teamhub.production_rework r JOIN scope s ON s.id=r.project_id WHERE r.organization_id=${org}
   GROUP BY r.entry_id,r.project_id
 ), e AS (
   SELECT x.*,s.quality_enabled,s.max_pending_days,
    COALESCE(r.recovered,0) AS recovered,COALESCE(r.rejected,0) AS rework_rejected,
    x.operational_date BETWEEN ${range.start}::date AND ${range.end}::date AS in_period,
    (s.quality_enabled AND x.status='approved' AND x.quality_approved IS NOT NULL AND x.quality_rejected IS NOT NULL AND x.quality_rework IS NOT NULL) AS classified,
    GREATEST(0,COALESCE(x.quality_rework,0)-COALESCE(r.recovered,0)-COALESCE(r.rejected,0)) AS outstanding
   FROM teamhub.production_entries x JOIN scope s ON s.id=x.project_id LEFT JOIN rw r ON r.entry_id=x.id AND r.project_id=x.project_id
   WHERE x.organization_id=${org}
 )
 SELECT s.id,s.quality_enabled,s.unit,s.enabled,s.max_reject_pct,s.max_rework_pct,s.max_pending_days,
  COALESCE(SUM(e.quantity) FILTER(WHERE e.in_period),0) AS gross,
  COALESCE(SUM(e.quantity) FILTER(WHERE e.in_period AND e.classified),0) AS classified,
  COALESCE(SUM(e.quality_approved) FILTER(WHERE e.in_period AND e.classified),0) AS first_approved,
  COALESCE(SUM(e.quality_rejected) FILTER(WHERE e.in_period AND e.classified),0) AS first_rejected,
  COALESCE(SUM(e.quality_rework) FILTER(WHERE e.in_period AND e.classified),0) AS rework_requested,
  COALESCE(SUM(e.recovered) FILTER(WHERE e.in_period AND e.classified),0) AS rework_recovered,
  COALESCE(SUM(e.rework_rejected) FILTER(WHERE e.in_period AND e.classified),0) AS rework_rejected,
  COALESCE(SUM(e.outstanding) FILTER(WHERE e.in_period AND e.classified),0) AS rework_open,
  COALESCE(SUM(e.quantity) FILTER(WHERE e.in_period AND e.status='awaiting_quality'),0) AS awaiting_qty,
  COALESCE(SUM(e.quantity) FILTER(WHERE e.in_period AND e.status='pending'),0) AS pending_qty,
  COALESCE(SUM(e.quantity) FILTER(WHERE e.in_period AND e.status='rejected'),0) AS rejected_entries_qty,
  COALESCE(SUM(e.quantity) FILTER(WHERE e.in_period AND e.status='approved' AND NOT e.classified),0) AS unclassified_qty,
  COUNT(e.id) FILTER(WHERE e.status='awaiting_quality')::int AS waiting_inspection,
  COUNT(e.id) FILTER(WHERE e.status='pending')::int AS waiting_approval,
  COUNT(e.id) FILTER(WHERE e.classified AND e.outstanding>0)::int AS waiting_rework,
  COUNT(e.id) FILTER(WHERE e.status='awaiting_quality' AND ${today}::date-(e.created_at AT TIME ZONE 'America/Fortaleza')::date>=s.max_pending_days)::int AS old_inspection,
  COUNT(e.id) FILTER(WHERE e.status='pending' AND ${today}::date-(COALESCE(e.quality_at,e.created_at) AT TIME ZONE 'America/Fortaleza')::date>=s.max_pending_days)::int AS old_approval,
  COUNT(e.id) FILTER(WHERE e.classified AND e.outstanding>0 AND ${today}::date-(COALESCE(e.decided_at,e.quality_at,e.created_at) AT TIME ZONE 'America/Fortaleza')::date>=s.max_pending_days)::int AS old_rework,
  COUNT(e.id) FILTER(WHERE (s.quality_enabled AND e.status='approved' AND NOT e.classified) OR (e.classified AND (e.quality_approved+e.quality_rejected+e.quality_rework<>e.quantity OR e.recovered+e.rework_rejected>e.quality_rework))
   OR e.rework_processed<>e.recovered+e.rework_rejected)::int AS integrity_issues
 FROM scope s LEFT JOIN e ON e.project_id=s.id
 GROUP BY s.id,s.quality_enabled,s.unit,s.enabled,s.max_reject_pct,s.max_rework_pct,s.max_pending_days`;
 return {range,cards:rows.map(r=>({id:r.id,unit:r.unit,...qualityMetrics(r)}))};
}
export async function productionQualityQueue(sql,org,id){
 return sql`SELECT e.id,e.operational_date,e.shift_name,e.quantity,e.quality_rework,
  COALESCE(NULLIF(pr.display_name,''),NULLIF(pr.email,''),'Colaborador') AS author_name,
  e.rework_processed, GREATEST(0,e.quality_rework-e.rework_processed) AS remaining
 FROM teamhub.production_entries e LEFT JOIN teamhub.member_profiles pr ON pr.auth_subject=e.author_subject
 WHERE e.organization_id=${org} AND e.project_id=${id} AND e.status='approved' AND e.quality_rework>e.rework_processed
 ORDER BY e.operational_date,e.created_at LIMIT 100`;
}
export async function saveQualityPolicy(sql,org,id,subject,policy){
 const rows=await sql`WITH saved AS(
  INSERT INTO teamhub.production_quality_policy(organization_id,project_id,enabled,max_reject_pct,max_rework_pct,max_pending_days,updated_by_subject)
  VALUES(${org},${id},${policy.enabled},${policy.max_reject_pct},${policy.max_rework_pct},${policy.max_pending_days},${subject})
  ON CONFLICT(organization_id,project_id) DO UPDATE SET enabled=excluded.enabled,max_reject_pct=excluded.max_reject_pct,max_rework_pct=excluded.max_rework_pct,max_pending_days=excluded.max_pending_days,updated_by_subject=excluded.updated_by_subject,updated_at=now()
  RETURNING enabled,max_reject_pct,max_rework_pct,max_pending_days
 ), audit AS(
  INSERT INTO teamhub.production_audit(organization_id,project_id,actor_subject,action,details)
  SELECT ${org},${id},${subject},'quality.policy.updated',to_jsonb(saved) FROM saved RETURNING id
 ) SELECT * FROM saved`;
 return rows[0];
}
export async function recordRework(sql,{org,id,eid,subject,approved,rejected,requestId,note}){
 try{
  const rows=await sql`WITH recorded AS (
   INSERT INTO teamhub.production_rework(organization_id,project_id,entry_id,approved,rejected,operator_subject,client_request_id,note)
   VALUES(${org},${id},${eid},${approved},${rejected},${subject},${requestId}::uuid,${note}) RETURNING id,entry_id
  ), audit AS(
   INSERT INTO teamhub.production_audit(organization_id,project_id,entry_id,actor_subject,action,details)
   SELECT ${org},${id},entry_id,${subject},'rework',jsonb_build_object('approved',${approved}::numeric,'rejected',${rejected}::numeric,'note',${note}::text,'record_id',recorded.id::text) FROM recorded RETURNING id
  ) SELECT recorded.id FROM recorded`;
  if(!rows.length)fail('Retrabalho excede o saldo ou registro indisponível.',409);
  return rows[0];
 }catch(e){if(e.code==='23505')fail('Resultado de retrabalho já registrado. Atualize os indicadores.',409);if(e.code==='23514')fail('Retrabalho excede o saldo ou registro indisponível.',409);throw e}
}
