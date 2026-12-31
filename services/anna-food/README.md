# AnnA Food 0.0.1 — FOOD-00/01, laboratório
Plano Diretor AO-FOOD-PD-001 v1.0 e complementos 01–02. A prévia usa apenas memória da página, dados fictícios, sem login de cliente, sem dados pessoais, sem transações externas e sem armazenamento compartilhado. Os botões de perfis são simulações, não controle de autorização. Não é aceito uso comercial.
## Fontes únicas
- Portal/Master: identidade e organização, concessões e perfis reais ainda não integrados; não acrescentar autorização implícita ao catálogo. Futuro API revalida sessão e escopo.
- Commerce PDV: contrato existente em services/anna-gestao-comercial/core.py (commercial_draft_preview) para anna.commercial.order-draft.v1. Rascunho Food somente, preço inteiro em centavos, quantidade em milésimos, moeda BRL, chave anna-food:; não registrar venda, estoque, recebimento, fiscal ou duplicar razão.
- Beauty Pro: reutiliza primitivas de comercial-core (isIdentifier, cents, clockMinutes) e identidade institucional. Não reutiliza agenda nem dados de clientes. Notificações futuras opt-in por Connect, sem compartilhar segredos ou ativação.
- Business/Pay: fiscal, liquidação e licenças reservadas aos contratos oficiais; sem integração real.
## Entrega
Núcleo de cardápio versionado, categorias e variantes, quantidades, disponibilidade e horários, modificadores obrigatórios/opcionais, preços e frete fictício; administração e preview mobile; aceite/preparo/pronto/entrega fictícios separados do recebimento simulado. Rascunho Commerce calculado e identificado, sem envio. Reedição não altera orçamento gravado. Dados não saem do navegador.
## Pendências sem mascarar
FOOD-00: inventário e homologação física de hardware/rede, definição de contrato por unidade. FOOD-01: autenticação e perfis reais, persistência isolada/tenant, logo/fotos e múltiplas jornadas/segmentos. FOOD-02: pedido online real sem login, link privado expirável, frete por zona, idempotência/concorrência transacional no servidor, capacidade e cardápio publicado. FOOD-03: KDS multiestação, tickets e expedição. Pizza multifração, açaí por peso, mesas/comandas e divisão de conta, estoque/produção e integração financeira em etapas posteriores. Não confundir simulação com piloto.

## v0.0.2 — administração persistente
Worker `anna-food`, PostgreSQL dedicado, cadastro e revisões Master-only. Permanece `public_enabled=false` por restrição do banco. A prévia local continua independente. A autenticação usa o Portal e a organização piloto AnnA One, sem ampliar permissões ou alterar Commerce. Aguardam liberação específica, equipe/horários avançados, logo, fotos e pedidos reais. Veja releases/food-01-catalog.md.

## v0.0.3 — identidade, calendário e prévia interna
Logo e fotos JPEG compactadas pelo navegador; Instagram e WhatsApp opcionais; horário semanal e datas especiais; retirada/entrega e taxa definida pelo estabelecimento. Documentos antigos continuam válidos, e os novos campos entram em revisões imutáveis. Prévia responsiva apenas no painel Master. Nenhum envio pelo WhatsApp, pedido público, pagamento, nota fiscal ou integração com Commerce foi habilitado. As imagens são limitadas pelo tamanho total do cardápio (100 KB); múltiplas fotos detalhadas exigirão armazenamento separado futuramente.

## v0.0.4 — pedidos internos fictícios e fila
Pedido persistido a partir da revisão salva. Preço, adicionais, frete, horário e capacidade calculados/confirmados pelo servidor. Idempotência por UUID, código curto, atualização de estado com controle de versão, histórico de cada alteração e RLS. Somente Master, unidade fictícia ativa (slug cozinha-ficticia-*), nenhuma identificação real de cliente, nenhum envio, pagamento, emissão ou publicação do cardápio. A capacidade diária inclui pedidos entregues e cancelados após preparo. Limite 250 pedidos fictícios por unidade/dia, lista de 100 mais recentes. Migração 002 aditiva, no banco exclusivo Food. A autorização de clientes anônimos será uma etapa separada.

## v0.0.5 — painel de cozinha e expedição (KDS)
Tela exclusiva Master, quatro colunas e contadores, ordem de chegada, atualização a cada 20 segundos apenas quando visível (opcional), etapas recebimento/preparo/pronto/entrega, ticket interno não fiscal com impressão manual 72 mm. Lista de 150 pedidos ativos mais antigos com sinalização de truncagem, separada do histórico. Sem impressão automática, sem perfil separado de garçom/cozinheiro, sem mensagens ao cliente, sem abertura pública. Sem alteração de schema.
