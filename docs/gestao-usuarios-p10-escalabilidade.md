# P10 — Desempenho e escalabilidade: relatório técnico

## Execução comprovada em 03/12/2026
GitHub Actions: https://github.com/elisonborges/anna-one/actions/runs/47131864506 (success).
Código: worker-auditoria/tests/organization-scale-p10.mjs. PostgreSQL 16 descartável, 4 CPUs, ~15 GB RAM, pool 20; handlers reais invocados em Node, JWT assinado localmente, Auth e direitos comerciais simulados. 500 professores, duas instituições (segunda usada para isolamento), 90.000 registros sintéticos iniciais, 180 por professor. Não houve tráfego de carga na produção nem envio de mensagens. Produção usa PostgreSQL 18, Neon HTTP e Cloudflare Workers; tempos não são previsões de produção.

| Cenário | Requisições | SQL | P95 (ms) | P99 (ms) | Duração (s) | Erros inesperados |
|---|---:|---:|---:|---:|---:|---:|
| Anual sem índices, 100 professores | 300 | 1100 | 1908 | 1929 | 1,941 | 0 |
| Anual com índices, 100 professores | 300 | 1100 | 1619 | 1642 | 1,661 | 0 |
| Anual sem índices, 500 professores | 1500 | 5500 | 9001 | 9186 | 9,266 | 0 |
| Anual com índices, 500 professores | 1500 | 5500 | 8065 | 8192 | 8,253 | 0 |
| Sustentado 30 s, 50 professores | 5967 | 21879 | 618 | 706 | 30,630 | 0 |
| Escrita simultânea 500 agendas | 500 | 1500 | 456 | 462 | 0,476 | 0 |

Total medido: 11.815 requisições, 39.018 consultas SQL, 1.054.276.720 bytes de respostas JSON sem compressão, zero falhas inesperadas. 700 recusas esperadas (403), 90.500 registros finais, 500 novos registros, suspensão de 500 vínculos e preservação da segunda organização. Emissão/aceite de 500 convites também concluídos, sem envio real. Os lotes foram executados no limite de 500.

## Índices candidatos
organization-performance-p10.sql cria quatro índices: membership por usuário ativo, daily entries por autor/data, atribuições por instituição/ano/usuário e e-mail normalizado. Comparação sequencial na mesma fixture (não é ensaio controlado repetido; aquecimento de cache pode influenciar). P95 reduziu 15,1% com 100 professores e 10,4% com 500. Armazenamento da agenda_daily_entries passou de 64.864.256 para 68.550.656 bytes (+3.686.400 bytes). Índices candidatos ainda não implantados; avaliar custo de escrita e EXPLAIN em ambiente representativo antes de autorizar migração.

## Gargalo prioritário
No cenário de 500 professores, 1.500 respostas de três rotas somaram 164.532.110 bytes (~164,5 MB); três chamadas/usuário geram em média 329 kB e 11 consultas SQL. O pico anual continua elevado: P95 8,065 s. Na carga sustentada, 5.967 chamadas em 30,63 s retornaram ~654,5 MB de JSON. A resposta HTTP descomprimida não é o mesmo que egress faturado pelo Neon; não usar como medida de tráfego real. Recomendar reduzir campos, paginação por período, carregamento sob demanda de histórico e evitar refetch redundante; preservar autorização atual, funcionalidade integral e acesso ao histórico. Não introduzir cache de permissões que atrase revogação. Meta proposta para homologação: P95 <= 2 s no pico de 500 professores, sem perdas e sem aumento relevante de custo. Repetir ensaio comparável e realizar teste prolongado de minutos/horas antes de afirmar capacidade sustentada.

## Franquias e dimensionamento (03/12/2026)
Cloudflare Free: 100.000 chamadas/dia por conta, CPU 10 ms por invocação; https://developers.cloudflare.com/workers/platform/limits/. Neon Free divulgado: 100 CU-horas/mês por projeto e 1 GB de armazenamento/projeto; https://neon.com/blog/neon-free-plan-1-gb-per-project. O projeto central consultado informa limite 1.073.741.824 bytes, min 0,25/max 2 CU, database ~24.231.936 bytes. São limites/configuração, não confirmação de folga de todas as franquias da conta. Consumo informado no período desde 01/12: 20.151 compute_time_seconds (~5,60 horas se convertido em CU-horas conforme métrica do fornecedor); não presumir que a projeção linear represente demanda futura.
Hipótese 20 requisições dinâmicas/profissional/dia: 500=10.000/dia, 1.000=20.000/dia, 2.000=40.000/dia, 5.000=100.000/dia. Compartilhamento com outros módulos/usuários e novas chamadas de Auth não incluídas. 0,25 CU x 8 h x 22 dias=44 CU-horas; 0,5 CU médio=88; 1 CU médio=176. O consumo real depende de período ativo, autoscaling e carga. Não confundir 2 CU máximos com 2 CPUs locais. 90.000 registros sintéticos de Agenda com índices ocupam ~68,6 MB nessa tabela; não inclui todo histórico de auditoria de aulas, anexos, outros módulos ou banco completo, portanto projeção de armazenamento é parcial.

## Decisão de liberação
P10: benchmark inicial aprovado em integridade; otimização candidata avaliada; capacidade de 500 usuários simultâneos em produção NÃO homologada. Próximo incremento: redução de carga de leitura/payload e nova medição, depois teste representativo de infraestrutura autorizado e com limite de consumo, sem contratar serviços. Manter a entrega P0–P9 e esta branch separadas de produção. Nenhuma alteração em Neon/Cloudflare ou publicação foi realizada.
