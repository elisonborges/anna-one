# AnnA Auditoria — homologação técnica v1.6
**Referência:** 23/12/2026 (horário de Brasília). Versão de aplicação 1.6.0, commit 9d9d9d0; Worker 60c3d29e.
 
## Resultado
- 52/52 testes isolados executados duas vezes, inclusive instalação reproduzível com npm ci; 0 vulnerabilidades conhecidas nas dependências de produção no npm audit da amostra.
- GitHub Pages publicou com sucesso o relatório institucional; a interface real do Master consultou 24/24 eventos da organização piloto. A filtragem de coleta e reconciliação retornou 4/4; CSV gerado com confirmação. O banco registrou uma única operação de exportação (4 linhas, categoria e formato), sem alterar os 57 registros existentes. A comparação pré/pós foi realizada por hash agregado dos registros originais, sem copiar os conteúdos.
- As sete tabelas centrais de auditoria têm RLS ativo; os dois gatilhos de proteção de histórico estão em modo ALWAYS. O runtime não pode atualizar, excluir nem truncar a trilha; o coletor central não tem acesso direto a tabelas da auditoria, public ou business. As funções de relatório e coleta têm grants separados; o cliente autenticado não executa os RPCs de relatório ou de coleta.
- A liberação institucional permaneceu desativada; o Master teve acesso ao relatório projetado sem modificar permissões. Não foi criado administrador institucional fictício para acessar dados reais.
- Duas fontes automáticas (Flow e Display) autorizadas somente na organização piloto, ambas com última coleta bem-sucedida e reconciliação concluída. Não se declara cobertura universal ou sincronização integral de todos os módulos.
- Novo workflow de regressão executa em PR/push relacionados e por acionamento manual, com dependências bloqueadas, sem secrets, sem consulta a produção, sem publicação de Worker. O workflow de coleta foi preservado.

## Pendências reais, antes de ampliar o piloto
1. Homologar administrador institucional real, incluindo acesso, revogação, filtros e exportação, depois de liberação explícita pelo Master.
2. Conferir a primeira execução periódica programada (não confundir os lotes já realizados manualmente/pelo push com a cadência agendada).
3. Especificar e homologar contratos das demais fontes antes de qualquer liberação; não modificar serviços nativos e não prometer cobertura de eventos históricos não coletados.
4. Concluir a revisão de credenciais legadas e dependências da infraestrutura compartilhada, sem revogação às cegas. A proteção append-only não é WORM e não limita um proprietário autorizado a mudar o DDL.
5. Consolidar a fonte atual completa do Worker compartilhado e seu processo de deploy, evitando reinstalar revisões antigas. Não executar o workflow legado de publicação baseado em revisão fixa antes de reconciliar a fonte e os serviços. O workflow novo não altera nem dispara essa publicação.
6. Aprovar requisitos de retenção/expurgo e recuperação histórica fora das janelas de reconciliação. Nenhum expurgo ou exclusão automática foi ativado.
 
A homologação técnica da v1.6 não substitui a aceitação institucional. Não há nova infraestrutura paga.
