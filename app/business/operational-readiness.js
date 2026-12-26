// Compact, read-only operational overview. Counts are evidence, not acceptance.
const familyLabels={commercial:'Comercial',contract:'Contratos',financial:'Financeiro',supply:'Compras e estoque',fiscal:'GED e fiscal',management:'Controladoria',personnel:'RH e DP',workops:'Operações',advanced:'Projetos/locações',portal:'Portais/Contábil',marketing:'Marketing',tax_preparation:'Preparação fiscal',partner_commercial:'Guia e Media'};
export function renderOperationalReadiness(host,d,{node,metrics,table}){
 const n=(x,k)=>{const v=x?.[k];if(!Number.isSafeInteger(v)||v<0)throw Error('Indicador de consolidação indisponível.');return v;};
 if(d?.schema_version!==1||d.official_fiscal_emission!==false||d.automatic_external_delivery!==false||d.institutional_acceptance_confirmed!==false||!Array.isArray(d.receipts)||d.receipts.length!==Object.keys(familyLabels).length||new Set(d.receipts.map(r=>r.family)).size!==d.receipts.length||d.receipts.some(r=>!Object.hasOwn(familyLabels,r.family)))throw Error('Consolidação operacional indisponível.');
 const s=d.security,c=d.commercial,p=d.payments,f=d.fiscal,g=d.partners;
 const bad=n(s,'unprotected_tables'),destructive=n(s,'runtime_destructive'),master=n(s,'isolated_master_tables');
 if(typeof s.master_private!=='boolean')throw Error('Proteção Master não confirmada.');
 const incomplete=d.receipts.reduce((a,r)=>a+n(r,'incomplete'),0),total=d.receipts.reduce((a,r)=>a+n(r,'total'),0);
 const continuity=d.continuity,continuityKeys=['role_memberships','owned_relations','owned_functions','owned_schemas','public_tables','authenticated_tables','exposed_definers'];
 if(continuity?.schema_version!==1||typeof continuity.role_restricted!=='boolean'||continuity.production_restore_verified!==false||continuity.recovery_automatic!==false)throw Error('Diagnóstico de continuidade indisponível.');
 const continuitySafe=continuity.role_restricted&&continuityKeys.every(k=>n(continuity,k)===0);
 const ok=bad===0&&destructive===0&&master===1&&s.master_private===true&&continuitySafe;
 host.append(node('h3','Consolidação operacional'),node('p',ok?'Controles de acesso consultados: nenhuma exposição de tabela ou permissão destrutiva detectada.':'Atenção: configuração de segurança exige revisão antes de operações reais.',ok?'notice':'notice caution'));
 metrics(host,'Proteção do banco e recibos',[['Tabelas auditadas',n(s,'tables')],['RLS forçada',n(s,'forced_rls')],['Tabela Master isolada',master],['Sem proteção esperada',bad],['Permissão de apagar/truncar',destructive],['Recibos do operador',total],['Recibos incompletos',incomplete]]);
 const protection=node('details',undefined,'corporate-box');protection.append(node('summary','Segurança e continuidade'));
 protection.append(node('p',continuitySafe?'Privilégios adicionais consultados: nenhuma exposição identificada.':'Revisar privilégios e propriedade antes da operação real.',continuitySafe?'notice':'notice caution'));
 metrics(protection,'Credencial e isolamento',[['Credencial restrita',continuity.role_restricted?'Sim':'Revisar'],['Associações a outras roles',n(continuity,'role_memberships')],['Relações próprias',n(continuity,'owned_relations')],['Funções próprias',n(continuity,'owned_functions')],['Esquemas próprios',n(continuity,'owned_schemas')],['Tabelas expostas a PUBLIC',n(continuity,'public_tables')],['Tabelas expostas a authenticated',n(continuity,'authenticated_tables')],['Funções privilegiadas expostas',n(continuity,'exposed_definers')]]);
 table(protection,'Roteiro de recuperação',['Controle','Procedimento'],[
 ['Ensaio de recuperação','Validação de publicação em banco descartável, com dados fictícios. Não equivale a restauração de backup real do Neon.'],
 ['Cópia institucional','Master e administrador devem manter cópia autorizada, criptografada e independente; confirmar integridade e guarda em HD externo ou computador institucional.'],
 ['Recuperação','Restaurar primeiro em ambiente isolado; validar registros, documentos e permissões. Nunca sobrescrever produção durante o ensaio.'],
 ['Operações simultâneas','Consultar recibo e saldo antes de repetir solicitação com resultado incerto. Não reenviar cobranças nem liberar licenças automaticamente.'],
 ['Aceite real','Pendente de restauração de cópia institucional, identidade/permissões verificadas e autorização do responsável.']
 ]);
 protection.append(node('p','O painel não gera, baixa ou restaura backups reais, não altera credenciais e não confirma RPO/RTO de produção.','muted small'));host.append(protection);
 table(host,'Jornada empresarial · registros no ambiente',['Área','Histórico e situação','A conferir'],[
 ['Comercial e licenças',n(c,'orders')+' pedidos · '+n(c,'active_contracts')+' contratos ativos · '+n(c,'license_rights')+' direitos · '+n(c,'active_allocations')+' distribuições',n(c,'master_review_pending')+' aguardam decisão Master · '+n(c,'master_decision_events')+' eventos históricos de decisão'],
 ['InfinitePay',n(p,'checkouts')+' tentativas · '+n(p,'reconciled_active')+' conciliações vigentes · '+n(p,'reversed')+' estornos',n(p,'reserved_without_url')+' sem link confirmado · '+n(p,'expired_without_confirmation')+' expiradas sem confirmação · '+n(p,'confirmed_not_reconciled')+' confirmadas sem conciliação'],
 ['Preparação fiscal',n(f,'preparations')+' preparações · '+n(f,'reviewed')+' revisadas · '+n(f,'rejected')+' rejeitadas · '+n(f,'withdrawn')+' retiradas',n(f,'pending_review')+' aguardam revisão; nenhuma emissão oficial por esta consulta'],
 ['Guia e Media Network',n(g,'guia_references')+' referências Guia · '+n(g,'media_references')+' referências Media · '+n(g,'hypothetical_commissions')+' simulações','Nenhuma comissão devida ou repasse automático'],
 ['Homologação institucional','Não confirmada por este painel','Validar operações reais, contador, dados fiscais, contratos e concessões autorizadas']
 ]);
 host.append(node('p','Zero indica ausência de registros visíveis, não aprovação operacional. Recibos são restritos ao operador autenticado. A consulta não testa disponibilidade remota, não altera dados, não libera licenças e não emite documentos fiscais.','muted small'));
 const homolog=node('details',undefined,'corporate-box');homolog.append(node('summary','Roteiro de homologação operacional'));
 homolog.append(node('p','Ensaio técnico isolado previsto na validação de publicação. Dados fictícios, respostas de pagamento simuladas e decisão Master simulada; nenhum lançamento ou acesso real é criado pelo roteiro.','notice'));
 table(homolog,'Conferência do início ao fim',['Etapa','Evidência a conferir'],[
 ['1 · Cadastro e escopo','Empresa própria, matriz e cliente cadastrados; vínculo institucional e perfis autorizados pelo Portal.'],
 ['2 · Comercial e contrato','Preço vigente, proposta aprovada e aceita, pedido convertido e contrato assinado/ativo.'],
 ['3 · Pagamento e conciliação','Confirmar o pagamento na origem, conferir o recebível exato, taxas, líquido e extrato; não repetir checkout incerto.'],
 ['4 · Licença e Master','Solicitação comercial, aprovação explícita pelo Master e verificação restrita à AnnA One; não equivale a concessão individual.'],
 ['5 · Revogação e histórico','Revogar a origem comercial sem afetar concessões manuais; conferir decisão, recibos e eventos Connect.'],
 ['6 · Aceite institucional','Confirmar dados reais, contrato, credencial de lojista, contabilidade/fiscal e operação autorizada; registrar aceite por responsável.']
 ]);
 homolog.append(node('p','Pendente: aceite institucional real, homologação do lojista e fiscal, backup institucional e validação com o contador. Este roteiro não executa pagamentos, emissões, concessões nem simulações na produção.','muted small'));host.append(homolog);
 const detail=node('details',undefined,'corporate-box');
 detail.append(node('summary','Detalhes dos recibos por área'));table(detail,'Recibos do operador',['Área','Total','Incompletos'],d.receipts.map(r=>[familyLabels[r.family],n(r,'total'),n(r,'incomplete')]));
 host.append(detail);
}
