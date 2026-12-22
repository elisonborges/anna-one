# AnnA Flow v1.5.25 — Experiência digital de atendimento
Plano Diretor v2.0, implementação incremental sobre a v1.5.24 com Resend e Design System v1.0.

## Entregas
- Administração institucional por unidade: seis opções independentes e desligadas por padrão (alertas, posição/estimativa, pesquisa, acompanhante, cancelamento, mais tempo), permissões e auditoria.
- Posição momentânea replica a chamada por serviço/prioridade, excluindo encaminhamentos sem aceite. Faixa de espera somente com pelo menos 20 amostras de atendimentos concluídos, atividade observada nos últimos 20 minutos, sem guichês compartilhados, transferências/retornos complexos ou atendimento simultâneo de outros serviços. Faixa aproximada, não previsão garantida; sem dados confiáveis mostra indisponibilidade.
- Avisos opcionais no navegador com página aberta, sem push, serviço externo ou envio de e-mail; indicação visual, vibração e notificação quando suportadas.
- Acompanhante com token hash isolado, somente código/estado/prazo, até duas horas e limitado à validade do titular; gerar novo link ou renovar/revogar titular invalida o anterior. Desativar política revoga links. Não acessa jornada completa ou relatório.
- Cancelamento confirmado pelo cidadão somente para a própria senha em espera na unidade de origem sem central compartilhada. Não recicla numeração, não cancela atendimento em curso; trava transacional e evento histórico preservado.
- Pedido de mais tempo somente com chamada ativa própria na unidade de origem, uma vez por jornada. Indicado no guichê, sem prometer adiamento automático.
- Avaliação de 1 a 5 somente após conclusão, única por jornada, sem texto livre. Indicadores agregados por unidade dos últimos 30 dias; média somente com cinco ou mais respostas.
- Duas novas páginas e componentes publicados seguindo Design System aprovado: /journey-experience-settings.html e /companion.html. Informações integradas ao acompanhamento digital existente. 

## Dados e infraestrutura
Migração versionada, tabelas adicionais e ampliação da lista de tipos de evento sem remoção de registros. Preserva fluxo de papel, autenticação, permissões, quotas, Resend, layouts anteriores e hospedagem gratuita. Sem novas assinaturas.

## Validação
104 testes Node (92 regressões e 12 novos), teste SQL na branch de validação com rollback de dados fictícios, checagem de sintaxe e diferenças. A calibração estatística em uso real, comportamento de notificação conforme navegador/dispositivo, solicitações do cidadão observadas por atendente real, homologação física e decisões LGPD de retenção ainda requerem piloto autorizado. Não habilitar automaticamente em unidades existentes.

## Próxima etapa
v1.5.26: agendamento, pré-atendimento/check-in e retornos, com capacidade, tolerância de atraso e faltas. Priorizar automação de homologação e indicadores reais antes de expandir.
