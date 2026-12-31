# Beauty Pro v0.0.20 — homologação de e-mail isolada
- Controle exclusivo Master em Lembretes, sujeito à sessão Portal e organização piloto. Um único envio fictício, sem criar reservas, clientes, cobranças ou lembretes comerciais.
- Segredo Cloudflare EMAIL_TEST_CONFIG: JSON com enabled, id UUID único, expiresAt ISO, key de envio Resend e recipient autorizado. Janela máxima 60 minutos. Sem segredo válido a rota fica desabilitada; configurações EMAIL_AUTOMATION_ENABLED e WHATSAPP_AUTOMATION_ENABLED permanecem false.
- O destinatário não pode ser fornecido na chamada e é exibido parcialmente; tentativa reservada atomicamente antes do POST, mesmo em erro/timeout. A repetição é bloqueada. A resposta do provedor distingue aceito, falha e incerteza; entrega confirmada pelo painel Resend ou destinatário.
- Remetente AnnA Beauty Pro <beautypro@annaone.com.br>, assunto de teste explícito, sem dados de clientes. Segredo nunca no código, logs ou resposta; não manter chave de teste ativa além do aceite.
- Migração 017 cria somente trilha de teste isolada com RLS forçada. Nenhuma modificação de reserva. Testes Node/PGlite de janela, autorização, duplicidade e destinatário fixo.
