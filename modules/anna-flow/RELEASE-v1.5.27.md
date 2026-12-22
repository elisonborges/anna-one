# AnnA Flow v1.5.27 — Fluxos versionados e gestão operacional
Plano Diretor v2.0, evolução sobre a v1.5.26 publicada.

## Entregas
- Construtor web de fluxos por unidade/serviço inicial: etapas obrigatórias/opcionais, responsável por perfil, prazo orientativo, transições condicionais (normal, aprovado, pendência, alternativa, retorno) e aprovação explícita por administrador. Validação antes da publicação rejeita ciclos, serviços desativados/externos, etapas desconectadas e qualquer caminho que ignore uma etapa obrigatória.
- Versões publicadas imutáveis, inclusive por trigger no banco. Ativação somente quando publicada pelo administrador; desativar impede apenas novas jornadas. A emissão existente (totem, recepção, QR e check-in) fixa a versão no momento da emissão. Jornadas antigas sem fluxo associado permanecem inalteradas.
- Operação: valida perfil ao chamar e transferir, resultado e transição previstos, eventual aprovação de uso único e bloqueia conclusão antes da etapa final. O atendente vê versão, possíveis destinos, resultado e prazo. Cancelamento público autorizado encerra também o registro do fluxo.
- Exceção supervisionada com justificativa e trilha: suspende regras da jornada selecionada sem apagar etapas ou cancelar senha, mantendo permissões normais.
- Pausa de guichê lógico livre, por perfil autorizado na unidade, com motivo, duração de 5–120 minutos, retomada manual ou expiração automática. Nova chamada é bloqueada durante pausa, atendimento ativo não pode ser pausado.
- Redistribuição de senha em espera pelo administrador, motivo obrigatório, mesmo código/prioridade/jornada, entra no fim do serviço de destino, respeitando o fluxo versionado e aceite de encaminhamento. Auditoria inclui origem e destino.
- Construtor `/workflow-settings.html` e controles do operador com Design System aprovado, campos agrupados em grids responsivos, cabeçalho e rodapé institucionais; mantém tema escuro operacional aprovado no guichê.

## Limites e próximos passos
Construtor de fluxos desta versão configura grafo acíclico dentro de uma unidade, com uma etapa distinta por serviço; retornos podem seguir a etapa autorizada ou uma nova jornada via agenda. Roteamento entre órgãos continua disponível conforme matriz existente para jornadas sem fluxo local ativo ou exceção supervisionada; fluxos versionados interinstitucionais completos e repetição controlada da mesma etapa permanecem extensão posterior. Prazo indicativo sem escalonamento automático (monitoramento na v1.5.28). Pausa de guichê lógico não pausa outros órgãos que compartilham fisicamente o posto. Não ativamos fluxos reais automaticamente. Nenhum novo serviço pago, alteração de identidade ou exclusão de registros.

## Testes
133 testes Node (117 anteriores + 16 novos), teste de migração/imutabilidade/versões/isolamento/aprovação/pausas no Neon isolado com rollback das fixtures, sintaxe e diferenças verificadas. Homologação com operadores autenticados e teste de jornada completa física ainda necessária antes de declarar v1.6.0 pronta.

## Próxima versão
v1.5.28 — supervisão e monitoramento operacional, indicadores, dispositivos, alertas e detecção de gargalos; integrar os registros de agenda, fluxo, pausas e jornadas.
