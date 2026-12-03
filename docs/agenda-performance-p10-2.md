# P10.2 — Otimização de leitura da Agenda

## Implementação
- API diária: filtros opcionais month (2026–2100), entry_id e limit/offset até 200 por página, ordenação data/ID estável, autorização original preservada. Clientes antigos mantêm retorno limitado a 200 registros.
- Diário: month opcional do ano solicitado; consulta integral continua disponível para relatórios e links antigos. UI mostra totais do mês ou ano escolhido e avisa que a importação revalida duplicidades de todo o ano no servidor.
- Pendências: scope NOT MATERIALIZED permite ao planejador restringir varreduras; lista paginada sem reduzir contagem total. Não há cache de autorização.
- Interface Agenda: 30 registros por página na Agenda diária e pendências; filtros textuais locais referem-se à página exibida. Diário abre mês corrente (janeiro para outro ano), com opção Ano completo. Links de registro específico preservam acesso. Fila de impressão carregada quando selecionada.
- Índices P10 já usados no benchmark, ainda não aplicados em produção. Não altera armazenamento ou retenção.

## Medição
GitHub Actions https://github.com/elisonborges/anna-one/actions/runs/47166152433, conclusão success. PostgreSQL 16 descartável, 20 conexões, 500 docentes e 90 mil registros. Autenticação JWT assinada localmente. Mesmo ensaio comparou consulta anual compatível com consulta mensal/paginada:
- 100 docentes: P95 645 ms -> 294 ms; JSON 32.892.110 -> 5.467.660 bytes.
- 500 docentes: P95 2.717 ms -> 1.377 ms; JSON 164.614.110 -> 27.366.460 bytes (~83,4% menor); 1.500 requisições e 5.500 consultas SQL em cada cenário.
- Carga sustentada 30 s/50 docentes: 21.474 requisições, P95 19 ms. Total do ensaio: 27.322 requisições, 0 falhas inesperadas, 90.500 registros finais e isolamento preservado.
- O volume JSON não equivale a cobrança de egress Neon. Ensaio sequencial não elimina influência de cache e condições de executor. A meta P95 <= 2 s foi atingida na simulação mensal, não comprova capacidade de produção. Ainda exige teste representativo Cloudflare/Neon, CPU, latência de rede e franquias.

## Liberação
Backend baseado na entrega cumulativa P0–P10 ainda não implantada. Portal Agenda em branch separada, depende do suporte da API para paginação efetiva. Não publicar frontend antes do backend compatível e das migrações aprovadas. Testes finais de paginação/isolamento e UI em execução no momento da documentação. Não foram executadas migrações, exclusões, carga na produção ou contratação.
