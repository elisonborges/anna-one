# Beauty Pro v0.0.21 — piloto de lembretes automáticos restrito
- EMAIL_DELIVERY_MODE exige autorização explícita: pilot ou released. Sem modo, o transporte fica fechado. Modo released não aceita configuração de piloto residual.
- Pilot exige um endereço autorizado e expiração ISO de até 90 minutos, com máximo 2 envios por dia e mês (confirmação e lembrete), além da unidade e flags já existentes. Valida antes da adesão e imediatamente antes de cada chamada ao provedor. Destinatário fora do piloto ou janela expirada não recebe mensagens; reserva de tentativa cancelada e não repetida.
- Em produção, mantenha flags false até configurar chave de envio exclusiva, unidade fictícia, destinatário e janela. Não habilitar released para clientes sem a autorização do Master.
- O cron existente permanece a cada cinco minutos, sem instalar serviço pago. Nenhuma migração ou alteração em dados reais.
