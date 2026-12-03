# P10.7 — Homologação de capacidade e critérios de liberação

## Escopo e ambiente
Central de Gestão de Usuários e Agenda Educacional, código candidato P0–P10.2; não representa os demais módulos do ecossistema. Teste PostgreSQL 18 em serviço descartável com cgroups 1 CPU e 2 GiB, pool 8, autenticação JWT local. 500 professores, 90.000 agendas iniciais, uma revisão por agenda, confirmações e histórico do Diário para aproximadamente metade das agendas. Picos de 25/100/200/500 professores com três rotas simultâneas, carga sustentada de 60 segundos (50 usuários, pausa de 1 segundo por ciclo), gravação de 500 agendas, isolamento, suspensão e preservação de vínculo externo. Backup AES-256-GCM e restore local integral do cenário com fingerprints de conteúdo das tabelas; teste de objetos e preflight histórico com provedor simulado. Nenhum teste em infraestrutura real nem operação sobre dados reais.

## Limites verificados em 03/12/2026
Neon Free: 100 CU-h/projeto/mês; 1 GB/projeto e 20 GB agregados; 5 GB de transferência pública por projeto/mês; até 2 CU e suspensão após 5 minutos; histórico de restauração até 6h, sem SLA. https://neon.com/docs/introduction/plans
Cloudflare Workers Free: 100.000 solicitações/dia/conta e 10 ms CPU por invocação (latência total não é CPU). https://developers.cloudflare.com/workers/platform/limits/
R2 Standard: 10 GB-mês, 1M operações classe A e 10M classe B por mês, compartilhados. https://developers.cloudflare.com/r2/pricing/
Neon central: pg_database_size 24.231.936 bytes, limite do projeto 1.073.741.824 bytes, PostgreSQL 18.7, 23.895.135 bytes de transferência informada no período 01/12–01/01, 21.503 compute_time_seconds (~5,97 CU-h se métrica em CU-segundos), 71.004 active_time_seconds, 0 atribuições e registros diários. Catálogo Storage ainda ausente. Consulta somente leitura; pg_database_size não equivale exatamente ao tamanho lógico faturado. Não há dados reais suficientes para projetar padrões reais de uso.

## Orçamento e riscos
Exemplo 500 profissionais x 22 dias úteis x 20 chamadas/dia = 220.000 chamadas/mês e 10.000/dia, sem outros módulos. Para não ultrapassar 5 GB de transferência, orçamento médio de saída do banco ~22,7 kB por chamada (15,9 kB na meta de 70%). HTTP JSON medido NÃO é transferência faturada pelo Neon; medir saída efetiva do banco em ensaio autorizado e considerar autenticação, outras rotas, protocolos e tráfego compartilhado.
Com 8h/dia x 22 dias, 0,25 CU médio = 44 CU-h; 0,5 CU = 88; 1 CU = 176. Não confundir CPU local com CU nem extrapolar segundos de benchmark em fatura. Considerar todos os dias de uso e tempo ocioso até suspensão.
Calculadora local tools/anna-storage/capacity-budget.py recebe hipóteses explícitas de saída média do banco, chamadas, usuários, consumo externo, horas/CU e armazenamento. Classificação <70%, 70–85%, 85–95%, >=95%. Não é medição de faturamento nem bloqueio de provedor. Aplicar margem para os demais módulos; não contratar ou alterar planos automaticamente.

## Gates de liberação
1. Integridade: zero erros inesperados e restauração equivalente de todos os dados simulados; falha bloqueia implantação.
2. Desempenho: P95 <= 2 s no pico de 500 docentes no ensaio; se exceder, definir limite operacional e reduzir gargalo. Mesmo resultado aprovado não comprova Neon/Cloudflare em produção.
3. Custo: confirmar uso acumulado das franquias e medir egress/CPU reais em ambiente controlado autorizado, com limite de consumo. Alertas internos propostos aos 70/85/95%; ao aproximar limite, reduzir consultas redundantes/pausar tarefas opcionais e revisar capacidade, nunca eliminar histórico.
4. Retenção: validar política institucional, cópias independentes, acesso a arquivo histórico e backup de objetos real antes de qualquer migração/retirada. Criar rotina operacional de backup e testar recuperação; exportar cópia não libera espaço.
5. Implantação: preparar backup verificado de produção com operador autorizado; migrações em ordem; release backend e frontend coordenado; homologar com contas de teste, não usar dados reais no benchmark. R2 permanece desativado até validar binding, cotas e consumo. Escopo P0–P10 não foi publicado nesta etapa. Não criar conta, projeto, bucket ou plano pago.
6. Rollout gradual proposto: piloto com 25–50 professores, depois 100, 200 e 500, cada etapa condicionada às medições reais de latência, erros, egress, CU-h e crescimento do banco; sem SLA presumido. Demais módulos requerem inventário e ensaios próprios.

## Evidências
Workflow: https://github.com/elisonborges/anna-one/actions/runs/47167312671
Benchmark anterior P10.2: https://github.com/elisonborges/anna-one/actions/runs/47166152433
O resultado do novo ensaio será registrado nesta documentação somente após confirmação dos logs.
