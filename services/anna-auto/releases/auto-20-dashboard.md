# AnnA Auto 0.0.20 — Painel operacional
- Filas de recebidos, aguardando box, em execução, atrasados, prontos e encerrados; atalhos para cada OS. Atraso é sinal de previsão ultrapassada em atendimento ativo, não prazo contratual.
- Master registra/ajusta previsão em horário de Brasília, com motivo, revisões e histórico; reabertura invalida previsão anterior. Acompanhamento privado do cliente exibe previsão estimada quando válida; não há mensagem enviada.
- Migração 014 aditiva FORCE RLS e tabela append-only; backup com previsão; nenhuma mudança financeira, fiscal ou de estoque.

## Demais melhorias aprovadas neste incremento
- Solicitação de avaliação de 30 minutos pelo link privado de 24h emitido para veículo fictício já cadastrado, sete dias de horários disponíveis; sem novo cadastro de cliente/PII. Solicitação não reserva: Master aprova com revalidação de veículo, box, horário e unicidade; recusa/expiração/revogação preservadas. Migração 015.
- Planos preventivos por veículo, data ou quilometragem (primeiro limiar), última leitura registrada, configuração de avisos internos opcionais e próxima data/km calculada após registrar realização. Migração 016, view de medidores com security_invoker. Nenhum e-mail ou WhatsApp enviado.
- Margem bruta gerencial estimada por OS: custos de aquisição informados por linha de peça, mão de obra concluída registrada + custo não registrado informado, demais custos e valores aprovados. Dado desconhecido deixa margem incompleta. Revisões, reabertura, mão de obra e adicionais invalidam estimativas desatualizadas; OS cancelada excluída. Migração 017.
- Backup 25 grupos, compatível com anteriores, sem credenciais, tokens ou autoria pessoal. Perfis individuais da equipe permanecem somente consulta no piloto, sujeitos à autorização central e homologação. Nenhuma liberação comercial.
