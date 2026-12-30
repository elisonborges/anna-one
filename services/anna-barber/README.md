# AnnA Barber 0.0.1 — BAR-00 / GC-00

Fundação revisada em 29/12/2026. Escopo: piloto exclusivamente AnnA One, sem liberação de organização externa, sem cobrança e sem dados reais. A página `/app/barber/` é prévia funcional com dados fictícios, não aceita cadastro, reserva real ou pagamento. Não é o MVP administrativo.

## Auditoria do ecossistema

Baseline anna-one `4aab3390c8d0d2f5ffd0fc3423e74be35f5aad20`. `app/identity-flow-policy.mjs`, `app/master-session-binding.mjs`, `app/flow-acesso.js`, `app/nexus-acesso.js` demonstram login central Neon Auth e revalidação de ator/tokens; `worker-auditoria/src/flow-context.js` filtra identidade ativa/verificada, instituição, módulo, afinidade e concessões efetivas; `security/central-worker/README.md` adverte que a cópia de código central em main não corresponde integralmente ao runtime implantado. Não editar/deployar esse Worker nesta etapa. Para Barber reservar `anna-barber`, sem registrar/liberar em catálogo central. Admin requer `institution_admin`, instituição ativa, concessão efetiva e permissão individual explícita; Master validado pelo Portal entra apenas na organização piloto configurada no servidor. O adaptador `src/portal-context.mjs` é contrato interno que depende da verificação JWT do Portal (issuer/JWKS/audience/tempo), não aceita identidade do browser e ainda não está exposto. A verificação de sessão real e concessão ficam para BAR-01, sem login independente.

`app/business/V13-FINANCE-CYCLE-119-R5.md` comprova recibos idempotentes e estornos financeiros; `services/anna-one-business/releases/business-119-r23.md` comprova fila Connect explícita e revalidação de referência, sem transmissão automática. Não executar comando financeiro nem duplicar cliente, recebível, venda ou conta; o futuro contrato GC deverá manter referências/centavos, recibo de comando imutável, estorno, autorização Master e consentimento por organização. `connect/registry.json` diferencia planejado/verificado; somente registrar conexões reais após validação. WhatsApp, Resend, Pay e fiscal ficam inativos. Nenhuma mudança no Portal, Business, Connect, DNS ou banco real.

## Artefatos publicados

- `shared/commercial-core/appointment-quote.mjs`: centavos inteiros, duração, disponibilidade dentro da jornada e intervalo; uso tanto no navegador quanto no backend (sempre revalidar backend).
- `db/migrations/001_foundation.sql`: esquema novo isolado, 5 tabelas de unidade/profissional/serviço/vínculo/jornada, FK por organização/unidade, publicação pública desligada por padrão e RLS forçada. **Não aplicar em produção** antes de escolher branch Neon, revisar runtime de mínimo privilégio, modelo central de organização e verificar migração/reversão. Apenas backend confiável configura GUC na mesma transação depois de autorização; não conceder acesso SQL a clientes e não tratar GUC como identidade.
- `app/barber/`: prévia responsiva, oficial logo/header/footer, seleção fictícia de profissional e serviços, tempo/valor, jornada e simulação sem persistência. Sem campos de nome/telefone nesta etapa.
- Node e PGlite validam contratos, SQL PostgreSQL descartável e isolamento; Chromium testa fluxo público fictício em desktop e mobile.

## Próxima etapa BAR-01

Configurar backend e Neon em ambiente/branch dedicado após conferir cotas; resolver o endpoint central oficial a partir da versão implantada, registrar módulo desabilitado e aprovar piloto exclusivamente AnnA One; permitir cadastro real de unidade/profissionais/serviços/horários com Master/admin validado. Não habilitar reservas públicas até BAR-02 com transações concorrentes, nomes/telefones mínimos e links individuais seguros. Sem habilitação automática de serviços externos ou mudança de cobrança.
