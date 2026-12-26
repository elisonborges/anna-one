// Compact, read-only operational overview. Counts are evidence, not acceptance.
const familyLabels={commercial:'Comercial',contract:'Contratos',financial:'Financeiro',supply:'Compras e estoque',fiscal:'GED e fiscal',management:'Controladoria',personnel:'RH e DP',workops:'Operações',advanced:'Projetos/locações',portal:'Portais/Contábil',marketing:'Marketing',tax_preparation:'Preparação fiscal',partner_commercial:'Guia e Media'};
export function renderOperationalReadiness(host,d,{node,metrics,table}){
 const n=(x,k)=>{const v=x?.[k];if(!Number.isSafeInteger(v)||v<0)throw Error('Indicador de consolidação indisponível.');return v;};
 if(d?.schema_version!==1||d.official_fiscal_emission!==false||d.automatic_external_delivery!==false||d.institutional_acceptance_confirmed!==false||!Array.isArray(d.receipts)||d.receipts.length!==Object.keys(familyLabels).length||new Set(d.receipts.map(r=>r.family)).size!==d.receipts.length||d.receipts.some(r=>!Object.hasOwn(familyLabels,r.family)))throw Error('Consolidação operacional indisponível.');
 const s=d.security,c=d.commercial,p=d.payments,f=d.fiscal,g=d.partners;
 const bad=n(s,'unprotected_tables'),destructive=n(s,'runtime_destructive'),master=n(s,'isolated_master_tables');
 if(typeof s.master_private!=='boolean')throw Error('Proteção Master não confirmada.');
 const incomplete=d.receipts.reduce((a,r)=>a+n(r,'incomplete'),0),total=d.receipts.reduce((a,r)=>a+n(r,'total'),0);
 const ok=bad===0&&destructive===0&&master===1&&s.master_private===true;
 host.append(node('h3','Consolidação operacional'),node('p',ok?'Controles de acesso consultados: nenhuma exposição de tabela ou permissão destrutiva detectada.':'Atenção: configuração de segurança exige revisão antes de operações reais.',ok?'notice':'notice caution'));
 metrics(host,'Proteção do banco e recibos',[['Tabelas auditadas',n(s,'tables')],['RLS forçada',n(s,'forced_rls')],['Tabela Master isolada',master],['Sem proteção esperada',bad],['Permissão de apagar/truncar',destructive],['Recibos do operador',total],['Recibos incompletos',incomplete]]);
 table(host,'Jornada empresarial · registros no ambiente',['Área','Histórico e situação','A conferir'],[
 ['Comercial e licenças',n(c,'orders')+' pedidos · '+n(c,'active_contracts')+' contratos ativos · '+n(c,'license_rights')+' direitos · '+n(c,'active_allocations')+' distribuições',n(c,'master_review_pending')+' aguardam decisão Master · '+n(c,'master_decision_events')+' eventos históricos de decisão'],
 ['InfinitePay',n(p,'checkouts')+' tentativas · '+n(p,'reconciled_active')+' conciliações vigentes · '+n(p,'reversed')+' estornos',n(p,'reserved_without_url')+' sem link confirmado · '+n(p,'expired_without_confirmation')+' expiradas sem confirmação · '+n(p,'confirmed_not_reconciled')+' confirmadas sem conciliação'],
 ['Preparação fiscal',n(f,'preparations')+' preparações · '+n(f,'reviewed')+' revisadas · '+n(f,'rejected')+' rejeitadas · '+n(f,'withdrawn')+' retiradas',n(f,'pending_review')+' aguardam revisão; nenhuma emissão oficial por esta consulta'],
 ['Guia e Media Network',n(g,'guia_references')+' referências Guia · '+n(g,'media_references')+' referências Media · '+n(g,'hypothetical_commissions')+' simulações','Nenhuma comissão devida ou repasse automático'],
 ['Homologação institucional','Não confirmada por este painel','Validar operações reais, contador, dados fiscais, contratos e concessões autorizadas']
 ]);
 host.append(node('p','Zero indica ausência de registros visíveis, não aprovação operacional. Recibos são restritos ao operador autenticado. A consulta não testa disponibilidade remota, não altera dados, não libera licenças e não emite documentos fiscais.','muted small'));
 const detail=node('details',undefined,'corporate-box');
 detail.append(node('summary','Detalhes dos recibos por área'));table(detail,'Recibos do operador',['Área','Total','Incompletos'],d.receipts.map(r=>[familyLabels[r.family],n(r,'total'),n(r,'incomplete')]));
 host.append(detail);
}
