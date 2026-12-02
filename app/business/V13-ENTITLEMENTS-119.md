# 119–120 — entrega integrada Business / Master / Display (candidata)

## Implementação
- PR 257: correção de conciliação por contrato (078), registro idempotente e outbox (079), fontes manuais/comerciais independentes e decisão Master (080), escopo explícito por tela/canal/instituição e capacidade por dispositivo (081), evento transacional de decisão Master (082).
- Business: registro institucional e de tela, confirmação e justificativa da decisão, GET /v1/connect/display/v1?seller=UUID&institution=UUID (proprietário; catálogo, pedidos, direitos e eventos, sem dados de pagamento). As APIs reusam o cadastro, contratos e o Connect; nenhuma autorização individual implícita.
- PR 258: branch de publicação do Master feature/auditoria-integracao-v090, preservando Agenda e cron. HTTP e cron mantidos em http-handler.js; WorkerEntrypoint expõe displayScreenEntitlementV1 exclusivamente por service binding.
- PR anna-display#2: autenticação da tela pelo banco Display antes de consultar ANNA_CENTRAL; pull/heartbeat/ack reavaliam o escopo. O Player gerenciado não mantém reprodução após recusa ou expiração da autorização de até 60s. LAN, independente e público permanecem fora desse fluxo. Isso exige conectividade periódica para telas gerenciadas.
- Piloto comercial AnnA Display: ofertas institution/institution ou screen/device. Instituição e unidade são o cadastro Master existente; a tela é o UUID exato do canal/tela. Não deduzir acesso a filiais, telas alheias ou usuários. A API usa UUIDs informados pelo operador; o vínculo real é checado pelo Display no servidor. Não trata escopos de outros módulos como autorizados.

## Evidências
- Migrações 078–082 aplicadas somente no banco isolado test-anna-business-v09-57-58. Fixture SQL 119 e 120 com registros fictícios e rollback interno: aprovação, repetição, vigência, suspensão, pagamento ausente, revogação preservando acesso manual e isolamento da tela/canal/instituição. SQL de exportação planejado sob anna_business_runtime. Teste positivo completo como runtime não foi executável via SET ROLE (42501); não confundir com teste de autorização sem vínculo.
- Eventos Master inseridos no outbox existente; revisão reconciliada após decisão. Não declarar entrega externa automática.
- As PRs e os workflows são fontes de estado; verificar CI do head definitivo antes de liberar.

## Ordem de publicação (autorização de 119–120)
1. Confirmar backup/restauração e baseline de produção 077. Aplicar 078–082 em transação, não reaplicar anteriores. Testar permissões manuais, schema e identidade.
2. Após CI Master aprovado, mesclar PR 258 em feature/auditoria-integracao-v090. O workflow existente deploy-worker-auditoria.yml utiliza essa branch (não substituir pela main antiga). Disparar manualmente e verificar rotas e binding.
3. Mesclar PR 257 e executar deploy-worker-business.yml na main com publish=true. Confirmar job deploy e health; CI sozinho não publica.
4. Verificar binding ANNA_CENTRAL do Display para o Worker anna-one-auditoria em produção, inclusive chamada RPC v1 (a saúde HTTP não prova RPC). Só então mesclar PR Display #2, confirmar deploy Pages, testar tela autorizada/revogada fictícia e preservação de LAN/público.
5. Se falhar, não publicar etapa dependente; preservar versões atuais e corrigir. Não ativar pagamento real ou usar cadastro real para teste.

## Limites e bloqueios
Ainda não homologado em produção. O conector GitHub disponível não oferece workflow_dispatch; não alterar a política de publicação para contornar a etapa. O acesso Cloudflare/binding não foi confirmado. Estorno/chargeback do provedor, conciliação de taxas e aditivos/regras para demais módulos requerem validação/implementação especializada. A integração 120 ainda exige homologação funcional entre Workers/Pages, teste de escopo dos comandos administrativos e revisão de concorrência e custos. Não declarar o plano diretor inteiro concluído. Não houve contratação paga.
