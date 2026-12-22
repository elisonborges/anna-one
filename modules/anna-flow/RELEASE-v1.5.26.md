# AnnA Flow v1.5.26 — Agenda, pré-atendimento, check-in e retornos
Plano Diretor v2.0, sobre a v1.5.25 publicada.

## Entregas
- Agenda por unidade e serviço, com política desativada inicialmente; duração, capacidade, tolerância de atraso, antecedência, instruções e lista de documentos, horários individuais ou sequenciais no fuso institucional. Configurações numéricas preservadas por horário.
- Bloqueio de sobreposições na criação, abertura/fechamento administrativo, capacidade protegida por bloqueio transacional e trigger no banco. Fechar exige tratar reservas pendentes.
- Reserva pela equipe autenticada ou por QR/link público opcional e revogável de 30 dias. Token privado distinto em fragmento, somente hash persistido; uma reserva ativa por navegador/serviço, idempotência e acesso temporário à própria reserva.
- Consulta, reagendamento, cancelamento antes do limite e registro de faltas após a tolerância. Registro auditável e eventos de agenda. Retorno vinculado pelo protocolo anterior, somente mesmo serviço/unidade e uma reserva de retorno por jornada concluída; sem reabrir atendimento antigo.
- Check-in pela recepção autenticada ou pelo cidadão mediante opção local e declaração de presença. Emite senha na fila já existente, usando a mesma numeração, regra de prioridade, cobertura e jornada, sem avançar automaticamente na fila. Repetição devolve a mesma senha. Check-in anônimo restrito a serviços que não exigem identificação obrigatória.
- Novas páginas /appointment-staff.html e /appointment.html adotam Design System v1.0, navegação e formulário compacto. Revisão de layout de configurações da recepção, QR, senha digital, relatórios, experiência e emissão web: campos proporcionais, grids de duas a quatro colunas em desktop, reorganização no mobile, sem exclusão de controles.

## Segurança e limites
Não coleta nome, CPF, fotos, documentos ou dados clínicos nesta agenda. Instruções e checklist substituem anexos nesta etapa; upload permanece deliberadamente indisponível até definir a finalidade, autorização, armazenamento protegido e retenção por serviço. A presença autodeclarada não é geolocalização. A criação de uma reserva não emite senha nem altera filas antes do check-in. A política de agenda é opt-in; nenhuma agenda real ativada. Sem plano pago ou novo recurso de hospedagem. Regras de agendamento de recorrência contínua e atendimento identificado permanecem para evolução depois de homologação.

## Testes
117 testes automatizados Node (104 anteriores + 13 novos), SQL em branch isolada com rollback de fixtures, capacidade e isolamento de unidade, reagendamento e check-in idempotente. Verificação de IDs e preservação de controles/destinos nas telas compactadas. Homologação real de operações autenticadas de recepção, teste de QR em diferentes dispositivos e eventual proteção de anexos requerem piloto e regras de dados.

## Próxima etapa
v1.5.27 — construtor de fluxos de atendimento, transições versionadas e pausas. Recomenda-se em paralelo à evolução validar operação física de agendas, senhas e centrais antes da v1.6.0.
