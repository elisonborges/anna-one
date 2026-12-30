# Beauty Pro v0.0.18 — WhatsApp automático
## Fluxo
O gestor configura antecedência (15, 30 ou 60 min) e, após liberação Master, ativa a automação por estabelecimento. Cron a cada cinco minutos, limitado a cinco tentativas por rodada. Apenas reserva confirmada, consentida, futura, cliente que não chegou, unidade publicada e com número autorizado. Uma tentativa reservada atomicamente por reserva. Tentativa incerta não é repetida; revalidação antes do POST; cancelamento durante POST já iniciado não pode recolher mensagem externa. Nenhum texto promocional.

## Configuração protegida (piloto único)
- `WHATSAPP_AUTOMATION_ENABLED=false`, `WHATSAPP_COST_APPROVED=false` por padrão: cron não consulta Neon nem envia.
- `WHATSAPP_PILOT_UNIT_ID`: UUID da unidade explicitamente homologada.
- `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_GRAPH_VERSION`, `WHATSAPP_TEMPLATE_NAME`: identificadores oficiais, modelo aprovado UTILITY, linguagem pt_BR e quatro parâmetros posicionais: estabelecimento, data DD/MM/AAAA, hora HH:mm, profissional.
- Segredos Cloudflare: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`; nunca expor em código/cliente.
- `WHATSAPP_DAILY_LIMIT` e `WHATSAPP_MONTHLY_LIMIT`: tetos de tentativas por unidade (no máximo 100/dia e 3000/mês); não são orçamento em moeda. Confirmar tarifa aplicável e teto de gastos com Master antes de habilitar. Não presumir gratuidades.
- Modelo proposto: "Lembrete: seu atendimento em {{1}} está agendado para {{2}}, às {{3}}, com {{4}}. Caso precise alterar ou cancelar, fale com o estabelecimento. Para não receber novos lembretes, retire sua autorização na página de acompanhamento da reserva." A aprovação e o TTL do modelo devem ser confirmados no painel Meta antes do envio real.
- Webhook: `https://anna-barber.elisonborg.workers.dev/v1/webhooks/whatsapp`. Verificação de assinatura SHA-256 HMAC, número do piloto e ID da mensagem. Registrar apenas status, nunca conteúdo recebido; status monotônico.
- Testar apenas número próprio autorizado e dados fictícios antes de liberar. Esta entrega não cria conta, não contrata plano, não instala cartão, não envia mensagens externas. Testes do transporte usam respostas simuladas.
