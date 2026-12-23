# AnnA Connect v2.3 — Consolidação operacional (23/12/2026)
## Escopo
- Fluxo ponta a ponta com duas instituições fictícias, Master, administrador e professor. Login central representado por respostas verificadas de identidade; a função Edge real executa autorização e usa PostgreSQL isolado (PGlite) para persistência. A origem nativa e as rotas centrais são simuladas, não instituições reais.
- 31 solicitações ao handler: concessão, pedido, decisão Master, alteração nativa confirmada, replay sem duplicar, resultado incerto, reconciliação sem reenvio, evento único, ocorrência, resolução, reabertura, revogação e isolamento.
- Corrige omissão de serviços no monitoramento: antes trazia 1.000 amostras globais, permitindo que um serviço frequente ocultasse os demais. RPC read-only com última amostra por serviço, limite explícito de 500 serviços, somente service_role. Não altera a tabela ou coleta do Health Monitor. Amostra antiga não representa falha atual.
- Indicadores mais compactos no celular; catálogo, fluxo Master, histórico e vínculo de evento testados em 1440, 390 e 320 px.
## Testes
- `node --test connect/*-edge.test.mjs connect/*-db.test.mjs connect/stage1.test.mjs connect/health-latest.test.mjs connect/operational-e2e.test.mjs`: 43 testes aprovados.
- `node connect/reconciliation-browser.test.mjs`: quatro cenários Chromium (Master/administrador). Dependências de teste: PGlite 0.6.4, playwright-core 1.66.1 e @sparticuz/chromium 158.0.1; Node 24.
- A simulação usa as três definições existentes de RPC, incluídas como fixture de schema, além das migrações reais de comandos e reconciliação. Nenhum registro fictício na produção.
- P95 do handler local medido pelo teste; não representa SLA de serviços externos.
## Aceite restante
Piloto real autorizado por instituição e módulo, com pré-requisitos de liberação; Health Monitor precisa retomar coleta atual (último histórico às 12h00 BRT, não prova indisponibilidade). Apresentação e manual/fluxograma final. Nenhum recurso de origem foi ligado automaticamente.
