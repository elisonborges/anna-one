# AnnA Flow v1.5.28 — Central de supervisão operacional
Evolução do Plano Diretor v2.0 sobre a v1.5.27 publicada.

## Entregas
- Central responsiva, com cartões compactos, tabelas e filtros por instituição/central/órgão (Master), unidade, serviço e guichê, histórico das últimas 24 horas, 7 ou 30 dias. Administrador institucional vê apenas unidades atribuídas; Master autenticado deve selecionar instituição ou central ativa. Atendentes mantêm sua interface operacional, sem acesso indiscriminado à supervisão.
- Visão instantânea de filas, prioridades, aceite de encaminhamentos, atendimentos em curso, maior espera na etapa, guichês livres/ocupados/pausados/compartilhados, etapas acima do prazo, dispositivos e painéis sem vínculo.
- Guichês físicos compartilhados deduplicados na capacidade agregada; situação do posto cadastrado não mede disponibilidade humana.
- Histórico eventos: emitidas, chamadas, rechamadas, concluídas, faltas, cancelamentos voluntários, retornos e transferências (cross-org contada na origem uma vez). Tempos medianos e P90 de espera/atendimento pareados por jornada e serviço, com amostras explícitas e cumprimento da meta atual quando configurada. Nenhuma estimativa inventada.
- Indicadores de agendamentos, check-in, reagendamentos, faltas, cancelamentos, pedidos de mais tempo e satisfação (média apenas a partir de cinco respostas).
- Telemetria autenticada do último contato de TV, totem, recepção e terminal vinculados. Escritas no máximo a cada 30 segundos por equipamento; heartbeat a cada minuto em página visível, sem serviço adicional. Painéis sem vínculo e impressoras sem hardware comprovado aparecem como sem telemetria, não como falha física.
- Alertas configuráveis por unidade, desativados por padrão: tamanho da fila, tempo de espera, contato atrasado, fluxo acima do prazo. Incidentes persistentes, deduplicação de condição, escalonamento de severidade, reconhecimento auditado e resolução quando condição deixa de ser observada; novos episódios preservam histórico. Verificação manual ou a cada minuto enquanto painel aberto, sem prometer monitoramento em segundo plano / e-mail.
- Exportação de indicadores históricos agregados em CSV sob autorização e auditoria; proteção contra fórmulas em células. Sem nomes de cidadãos, documentos, senhas, tokens ou histórico individual no painel.
- Consulta periódica só recarrega a visão atual; histórico recalculado sob atualização explícita. Design System v1.0 e grids de até quatro colunas adaptativos ao celular.
    
## Validação
147 testes Node (133 regressões + 14 novos). Migração SQL e pares de eventos simulados validados em Neon isolado com rollback: dois órgãos, transferência contada uma vez, espera mediana 7,5 min, duração mediana 10 min, metas, persistência e resolução de alertas. 13 planos SQL adicionais verificados. Sintaxe/diff e arquivos registrados.

## Limites / continuidade
Nenhuma política alertas real ativada; não se deduz falha de rede por falta de contato. Homologação com unidades e dispositivos reais, carga e calibração de métricas pendentes. Não há coleta de telemetria de impressora física nem alertas fora da sessão de supervisão sem componente adicional autorizado. Sem custos novos, integrações comerciais ou remoção de dados.

Próxima v1.5.29: continuidade operacional, contingência, sincronização e recuperação; validar backups, conflitos e limites offline antes de liberar.
