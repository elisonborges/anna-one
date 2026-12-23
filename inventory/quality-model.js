export const alertLabels={no_identifier:'Sem patrimônio ou série',no_location:'Sem local estruturado',physical_missing:'Sem conferência encerrada',physical_stale:'Conferência desatualizada',physical_discrepancy:'Divergência física',physical_condition:'Avaria ou manutenção',technical_missing:'Sem coleta técnica',technical_stale:'Coleta desatualizada',low_ram:'RAM abaixo do limite',low_disk:'Espaço livre abaixo do limite',pair_expired:'Credencial expirada',pair_waiting:'Aguardando primeiro envio',pair_stale:'Sincronização desatualizada',sync_suspended:'Sincronização suspensa'};
export const physicalLabels={missing:'Sem conferência',not_found:'Não encontrado',confirmed:'Conferido',location_mismatch:'Local divergente',location_unknown:'Local não confirmado',unexpected_asset:'Ativo inesperado'};
export const statuses={available:'Disponível',in_use:'Em uso',maintenance:'Manutenção',stored:'Armazenado',retired:'Baixado'};
export const technicalSources={'portable-windows':'Windows','infra-rc8':'AnnA Infra'};
export const qualityDate=v=>{const d=v?new Date(v):null;return d&&Number.isFinite(+d)?new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeZone:'America/Fortaleza'}).format(d):'';};
const esc=v=>{let s=String(v??'');if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
export function exportQualityCSV(rows){
 const header=['Código','Ativo','Categoria','Patrimônio','Local','Situação','Qualidade (%)','Conferência','Data conferência','Coleta técnica','Fonte técnica','RAM GiB','Disco livre GiB','Alertas'];
 return '\uFEFF'+header.map(esc).join(';')+'\r\n'+rows.map(r=>[r.code,r.name,r.category,r.patrimony,r.location,statuses[r.status],r.score,physicalLabels[r.physical_finding]||r.physical_finding,qualityDate(r.physical_at),qualityDate(r.technical_at),technicalSources[r.technical_source]||'',r.ram_gib,r.free_disk_gib,(r.alerts||[]).map(a=>alertLabels[a]||a).join(' | ')].map(esc).join(';')).join('\r\n');
}
