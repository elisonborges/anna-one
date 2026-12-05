export function auditCsv(report){
 const f=report.filters,s=report.current_summary;
 const safe=v=>{let t=String(v??"");if(/^[\s\u0000-\u001f]*[=+\-@]/.test(t)||/^[\t\r\n]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"'};
 const line=a=>a.map(safe).join(";");
 const rows=[
 ["Organização",report.institution.name],["Identificador",report.institution.id],["Gerado em (UTC)",report.generated_at],["Período (Fortaleza)",f.from,f.to],["Categoria",f.category],["Responsável (ID)",f.actor_id||"Todos"],["Escopo","Eventos registrados P0–P7"],["Total de eventos no filtro",report.total],["Eventos neste arquivo",report.events.length],["Página",report.page,"Limite",report.size],
 ["Situação atual (não histórica)"],["Vínculos totais",s.total],["Ativos",s.active],["Suspensos",s.suspended],["Desligados",s.terminated],["Inativos anteriores",s.inactive],["Solicitações pendentes",s.pending_requests],["Permissões individuais habilitadas",s.enabled_permissions],["Atribuições docentes ativas",s.active_assignments],[],
 ["Data/hora (UTC)","Categoria","Ação","Responsável","ID responsável","Alvo","ID alvo","Quantidade registrada","Motivo","ID evento"],
 ...report.events.map(e=>[e.created_at,e.category,e.action,e.actor_name,e.actor_id,e.subject_name||e.subject_label,e.subject_id,e.item_count,e.reason,e.id])
 ];return "\uFEFF"+rows.map(line).join("\r\n")+"\r\n";
}
