# AnnA Flow v1.5.24 — Protocolo da jornada e relatório seguro por e-mail

## Entrega
- Protocolo administrativo estável e distinto da senha, gerado ao concluir uma jornada digital na mesma transação do evento de conclusão. Jornadas digitais anteriores já concluídas recebem protocolo por migração aditiva; nenhum evento ou dado anterior é removido. O protocolo aparece no acompanhamento após conclusão, independentemente do envio de e-mail.
- Administrador institucional da unidade de origem configura solicitação de relatório, prazo após conclusão (1–168 horas) e validade do link (5–60 minutos); recurso desligado por padrão. O QR individual deve estar válido na solicitação e verificação. Desativar revoga solicitações e links ativos; administrador também pode revogar individualmente, sem mudar a fila.
- Cidadão informa seu e-mail na página autorizada da própria jornada; recebe código de oito dígitos com validade de dez minutos, cinco tentativas e controle de taxa. O e-mail precisa ser confirmado antes do segundo envio. O segundo e-mail contém apenas link temporário para o relatório; hash do link, verificação e hash criptográfico do e-mail são persistidos, não o endereço em texto claro, código, token ou conteúdo do relatório. O provedor recebe o endereço para entrega solicitada.
- Link de download com token separado, aleatório derivado criptograficamente, escopo único de jornada, expiração, revogação, sem cache, fragmento de URL e consulta POST. Não pode ser criado por consulta de protocolo público. Acesso requer verificação anterior, aceite do provedor e regra da unidade; revogar a senha digital também invalida acesso. Auditoria de solicitação, verificação, rejeição, revogação e consulta sem endereço bruto ou segredos.
- Relatório apresenta protocolo, senha, prioridade, emissão, conclusão e eventos administrativos persistentes (transferências duplicadas entre órgãos são consolidadas). Sem nome, documento, identificação clínica, convênio, valores, justificativas internas ou dados de outras jornadas. Horários em UTC identificados. Impressão/salvar PDF pelo navegador; nenhum anexo sensível é enviado por e-mail. Nomes de serviços/unidades refletem os cadastros disponíveis, não um instantâneo histórico de rótulos. Jornadas com mais de 2.000 eventos devem ser consultadas pela instituição, sem truncamento silencioso.
- Integração Resend via API HTTPS e chaves de idempotência por pedido e fase, sem duplicação em repetição de falha de confirmação. Limites: 25 novas solicitações por 24 horas no módulo (configurável de 1 a 30), duas por jornada, três por hash de e-mail; cada solicitação reserva até dois envios. O orçamento compartilhado da conta Resend deve ser acompanhado, sem prometer custo zero garantido.

## Configuração indispensável para envio real
O Render de homologação ainda não possui as variáveis do Resend. Configure no ambiente do serviço, sem colar segredos em chats:
- `RESEND_API_KEY`: chave com permissão de envio restrita ao domínio verificado.
- `FLOW_REPORT_FROM`: remetente verificado no Resend (endereço ou nome + endereço).
- `FLOW_REPORT_PUBLIC_URL`: opcional, origem HTTPS oficial sem caminho; padrão é o domínio atual de homologação.
- `FLOW_REPORT_KEY`: opcional, segredo dedicado com pelo menos 24 caracteres; na ausência reutiliza a chave administrativa com separação criptográfica de finalidade. Planeje rotação; códigos/links pendentes podem ser invalidados.
- `FLOW_REPORT_DAILY_LIMIT`: opcional, 1–30 solicitações/24h, padrão 25.

O /health indica `reportMail:configured` ou `not_configured` (presença de configuração, não teste de entrega). Após configurar e redeploy, habilite em uma unidade fictícia e execute homologação de envio com destinatário autorizado. Não existe envio automático para destinatários reais nesta entrega.

## Testes e homologação
- `npm ci` e `npm test`: 84 testes cumulativos, incluindo geração, estabilidade do protocolo, escopo, código incorreto, bloqueio após cinco falhas, expiração/revogação, orçamento, entrega idempotente e adaptador Resend simulado.
- Migração `migration-v1.5.24.sql` validada em Neon isolado; `tests/journey-report-db.sql` reverte dados fictícios e valida integridade, bloqueios e protocolo. Aplicar ao banco de homologação antes do deploy, com recursos de envio desligados.
- Ainda necessária homologação autenticada das jornadas e da entrega real, teste do link em celular e impressão/PDF; validar política de retenção/expurgo e responsabilidades entre órgãos antes de uso externo. Expiração impede acesso, não exclui registros; nenhum expurgo automático ou contratação foi realizado.
