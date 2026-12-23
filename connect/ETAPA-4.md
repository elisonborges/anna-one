# AnnA Connect v2.1 — Etapa 4: controles nativos
23/12/2026.

## Fonte única
A liberação de acompanhamento e solicitações no Connect permanece distinta da liberação operacional efetiva. Agora o painel lê as políticas reais por instituição e permite ao Master executar quatro comandos explícitos nas APIs existentes, sem usar credencial nova nem substituir as políticas nativas:
- Agenda → Display: GET/PUT /v1/agenda/display, instituição explícita.
- Classroom → Display: GET /v1/display e POST /v1/display/policy, cabeçalho X-Institution-Id.
- Recepção → Flow e Recepção → Display: GET /api/integracoes e PATCH /api/integracoes/politica, cabeçalho X-Organization-Id, revisão nativa requerida.
- Correspondência Agenda: consulta somente da existência do vínculo no Connect; criação continua no painel Instituições.
- Inventory → Service Desk: política é por unidade, com sessão própria do Service Desk; atalho para controle de origem, sem inferência de estado global. Não se consulta ativo ou chamado real para adivinhar a política.
 
Cada comando recebe autorização Master central, valida a instituição, reconsulta o estado na fonte, exige estado esperado (e revisão nativa de Recepção), reserva um ID de operação auditado antes de enviar. A solicitação contém apenas a ação/identificadores, nunca credenciais ou dados de aluno. Sem reenvio automático após falha; leitura posterior verifica o estado. Agenda e Classroom possuem operação nativa explícita por booleano, mas não expõem revisão concorrente: a comparação é prévia, e o controle nativo continua soberano; nenhum bloqueio distribuído foi inventado. Toda desativação requer confirmação na interface porque pode invalidar avisos/encaminhamentos vigentes. Não publica conteúdo automaticamente.
A área institucional lê somente contratos liberados, usando token real do Portal na fonte. Não executa comandos nativos. Respostas do Connect contêm somente indicadores de política, sem listas de alunos, atividades, ocorrências ou avisos.
A tabela aditiva connect_native_commands tem RLS, acesso negado aos perfis públicos, chave única de operação e permissões de UPDATE apenas nos campos de resultado. Estados: pendente, confirmado, recusado, incerto. Falha de rede após tentativa não é tratada como sucesso nem causa reenvio. Nenhuma política real alterada pela publicação.

## Validação
8 testes isolados (API e banco), 3 cenários Chromium e 21 regressões anteriores. Em produção, somente consultas protegidas e diagnóstico de política. Homologação de integração com equipamento real e controles por unidade do Service Desk continuam pendentes.

## Reproduzir
Node 24, dependências de teste @electric-sql/pglite@0.6.4, playwright-core@1.66.1, @sparticuz/chromium@158.0.1: `node --test connect/native-db.test.mjs connect/native-edge.test.mjs`; da raiz, `node connect/native-browser.test.mjs`.
