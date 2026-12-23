# AnnA Connect — etapa 1 (v1.8 / catálogo 0.5.0)

23/12/2026. Diagnóstico: a função Edge v12 permitia apenas a origem GitHub Pages; o domínio oficial recebia 403 no preflight. O catálogo público fixo divergia do registro administrativo. O resumo chamava a rota de diagnóstico que escrevia um evento a cada visita.

## Entrega
- CORS por lista exata: annaone.com.br e elisonborges.github.io. Nenhum wildcard. Toda rota não-OPTIONS continua verificando o token e o Master no Worker central antes de acessar fontes.
- Código de origem da função Edge versionado em `connect/edge/anna-connect-institutions/index.ts`. Nenhum segredo literal, nenhuma migração, nenhuma sincronização ou gravação institucional promovida.
- `registry.json` é a fonte única para catálogo público e painel Master. Preserva todos os IDs e conexões anteriores e incorpora módulos atuais e integrações técnicas com aceite ainda pendente. Metadados de arquitetura exclusivamente, sem dados institucionais.
- O painel de resumo usa diagnóstico sem gravação (record=0); diagnóstico explicitamente solicitado preserva evento técnico e histórico. Data em pt-BR, fuso America/Sao_Paulo. Datas futuras não contam como medição recente.

## Sequência proposta
1. Acesso e catálogo confiável (esta versão).
2. Segurança das tabelas, privilégio mínimo, autorizações e identidade institucional; auditoria em isolamento antes de qualquer alteração.
3. Governança dos contratos por instituição, habilitação/revogação e evidência de homologação.
4. Eventos, idempotência, ocorrências e recuperação; integrar Health Monitor sem duplicá-lo.
5. Homologação operacional dos contratos atuais (Flow, Agenda, Classroom, Recepção, Display, Inventory, Desk, Nexus/Business); sem ativar pilotos de terceiros automaticamente.
6. Revisão visual, apresentação e manual completo.

## Limites
Não equivale a homologação real nem a disponibilidade contínua. Não cria serviços pagos; mantém ambientes existentes. Testes e publicação: ver PR, testes e verificações de produção. Documentação CORS: https://supabase.com/docs/guides/functions/cors.
