# AnnA Connect v2.0 — Etapa 3: governança institucional
23/12/2026

## O que foi implementado
- Área de governança com seis contratos: correspondência Agenda, Agenda→Display, Classroom→Display, Recepção→Flow, Recepção→Display, Inventory→Service Desk.
- Master libera/revoga **acompanhamento e solicitações no Connect** por instituição e contrato; sem liberação, negação por padrão.
- Administrador institucional autorizado pelo Portal vê somente suas instituições com ao menos um contrato liberado. Pode solicitar ativação, pausa ou retirar solicitação. Não pode liberar contrato próprio, mudar outra instituição ou abrir a Administração global.
- Portal consulta autorização real da nova área antes de exibir seu atalho. A autenticação continua Neon Auth/Portal. A API verifica Master ou `/v1/institution/me` e a função de administrador por instituição; nunca infere o vínculo pela lista agregada de módulos.
- Decisões e solicitações são registradas atomicamente com autor, papel, data, revisão, estado anterior e novo. Versão concorrente gera 409 e a interface recarrega o estado. Revogação encerra solicitações pendentes mantendo o histórico; reativação não recupera solicitação antiga.
- Duas tabelas aditivas com RLS, sem privilégios públicos e sem alterações/exclusão de registros anteriores; RPC security invoker, execução restrita ao service_role. Histórico de decisões somente leitura/append para service_role. Nenhuma política ativada em produção.
- Layout oficial, compacto e responsivo. Revalidação de permissões durante a sessão.

## Limite explícito
A liberação de uma solicitação no Connect **não ativa/desativa a integração no módulo de origem, não concede licenças nem acesso à operação de outros módulos**. Os controles nativos de Agenda, Classroom, Flow, Recepção, Inventory, Service Desk e Display continuam soberanos. O painel informa essa diferença e não simula ativação. Próxima etapa deve vincular os contratos aos controles nativos e validar eventos, sem duplicar fontes de verdade. 

## Validação
Node 24: 5 casos API, 5 banco isolado PGlite e 9 navegador (perfis Master, admin e bloqueado a 1440/390/320px); 21 regressões anteriores. Testes reais em produção somente consultas protegidas e estado inicial, sem habilitar instituição. Para reproduzir, instalar @electric-sql/pglite@0.6.4 playwright-core@1.66.1 @sparticuz/chromium@158.0.1 e executar `node --test connect/governance-edge.test.mjs connect/governance-db.test.mjs`, `node connect/governance-browser.test.mjs`.
