# AnnA Analytics — etapa 7: preparação de homologação institucional (24/12/2026)

Console Portal v0.3.8; API v0.3.7 permanece intacta. O painel Master de homologação consulta a autorização Portal, a revisão da governança, propriedades e contadores agregados de retenção, sem chamadas POST. A seleção e cinco conferências locais não persistem, não fazem aceite e não criam permissões. A cada troca de organização, alteração de propriedade ou decisão de governança, o roteiro é limpo; revogação e falha de sessão escondem o painel. O resumo é copiável, sem credenciais/identificadores de visitantes.

## Escopo e critérios para a decisão de piloto
1. Definir uma propriedade expressamente autorizada da organização AnnA One, finalidade, responsável, prazo e critérios de sucesso. Não vincular automaticamente outras instituições.
2. Revisar consentimento explícito, recusa/revogação e respeito DNT/GPC; validar que não há leitura ou persistência antes do consentimento. O SDK não prova por si só a licitude da atividade.
3. Definir retenção: 90 dias de eventos e 365 dias de contadores são proposta de simulação; não são política vigente. Confirmar procedimento de backup, retenção, resposta a titulares e descarte com responsável qualificado. Não habilitar expurgo.
4. Após autorização explícita, Master decide disponibilização institucional, permissões individuais no Portal, e aprovação de coleta; administrador somente dentro do escopo. Confirmar contas reais antes de liberar outros perfis.
5. Operar piloto limitado: testar pageview, atividade estimada, conversão, duplicata e recusa de consentimento sob escopo autorizado. Conferir relatórios, qualidade, limites (5.000 eventos/dia por propriedade), latência e consumo de infraestrutura gratuita. Validar revogação e reentrada desde o Portal.
6. Critério de interrupção: falha de isolamento, coleta sem consentimento, inconsistência de indicadores ou custo não aprovado. Master pode revogar aprovação ou desativar propriedade; dados e registros de decisão preservados. Abrir incidente e investigar antes de reativar.

**Status:** preparação técnica, sem disponibilização, sem novos usuários, nenhuma coleta automática ou decisão de privacidade. Homologação real e liberação devem ser aprovadas separadamente pelo Master; não confundir testes sintéticos com aceite institucional. Integrações de faturamento/Business ficam fora deste piloto.
