# AnnA Flow v1.5.20 — Centrais Integradas (candidato, não publicado)

## Implementação
- Rotas direcionais autorizadas pelo Master, entre serviços ativos de unidades vinculadas à mesma central. Cadastro e revogação na seção Centrais. Encaminhamento local anterior permanece.
- Operador autenticado e autorizado na unidade de origem pode encaminhar a chamada atual com justificativa administrativa. Duas filas bloqueadas em ordem determinística; movimentação e dois eventos persistentes na mesma transação. Código, UUID, prioridade, horário de emissão e posição segundo política do destino preservados. Rejeita chamada alterada, rota inativa, duplicidade e cobertura obrigatória incompatível. Modalidade/convênio não são copiados para outra instituição. Não inserir dados pessoais na justificativa.
- Totens/recepções vinculados podem selecionar serviços adicionais explicitamente concedidos pelo Master. Emissão usa o fluxo existente e retorna somente o comprovante, sem estado da fila externa. TVs vinculadas podem agregar chamadas autorizadas com campos mínimos. Não há compartilhamento implícito de uma central.
- Códigos de jornadas encaminhadas ficam reservados na unidade de emissão até conclusão, evitando reutilização após virada diária. Retornos de ausência dessas jornadas permanecem disponíveis.
- Desativação de rota/grant impede novas operações; não cancela atendimento já aceito. Nenhuma permissão externa é ativada pela migração.

## Liberação
1. Validar backup e schema da v1.5.19. Executar migration-v1.5.20.sql **em branch isolada** e verificar FKs, privilégios do usuário de aplicação, migração idempotente e regressão com dados fictícios.
2. Homologar dois clientes, rotas válidas/revogadas, corrida entre encaminhamentos e emissão, duplicidade, reautenticação, TVs/totens e impressão. Validar interface com login Master e atendente real de homologação.
3. Só após aceite e autorização específica, migrar o banco usado no Render e publicar o commit. Rollback do código somente com transferência interunidades desativada e jornadas abertas conciliadas; não apagar tabelas/eventos.
4. Testes locais: node --test tests/*.test.cjs; testes de API usam mocks, não provam a execução do SQL nem concorrência real.

## Limitações / continuidade
- Esta entrega não implementa ainda atribuição de guichê físico compartilhado entre instituições, agenda de guichês ou postos temporários, aceite/devolução formal por órgão, ordenação de todos os cadastros nem ciclo completo de inativação segura de todos os recursos. Não liberar a v1.5.20 como concluída operacionalmente antes de completar e homologar esses critérios.
- O encaminhamento entre unidades de instituições diferentes com cobertura obrigatória no destino é bloqueado até existir classificação autorizada no destino.
- Não houve alteração do banco publicado nem do Render neste trabalho.

## Complemento de 21/12
- Bloqueio de desvinculação de unidade com rotas ou concessões ativas.
- Aceite operacional registrado em auditoria na primeira chamada após encaminhamento; retorno entre órgãos usa rota reversa explicitamente configurada.
- Migração executada em branch Neon de validação; 33 testes locais aprovados. A homologação operacional completa ainda é necessária.
