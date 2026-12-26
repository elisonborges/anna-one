# AnnA Master e Portal — Etapa 11: homologação operacional de perfis
26/12/2026 · Escopo de piloto: organização AnnA One. IDB e demais organizações continuam independentes. Ausência de evidência não significa aprovação; nenhuma autorização nova implícita.
 
## Critérios de aceite
1. Usar conta e cadastro exclusivamente do Portal AnnA One. Selecionar somente instituição prevista no vínculo. Um usuário multi-institucional deve selecionar o escopo antes de operar.
2. Conferir condição do catálogo, instituição/matriz, origem manual/comercial, autorização individual e regras internas do módulo. O Master possui visão geral; administrador só a organização sob sua competência. Não confundir card visível com permissão de escrita.
3. Com contas de teste formalmente autorizadas, registrar um cenário positivo e dois negativos (módulo indisponível / outra organização). Confirmar que a API, não apenas a interface, rejeita a operação. Não usar cadastros reais de alunos, requisições fiscais, pagamentos, chamados ou avisos de terceiros nas simulações.
4. Revogar somente a concessão fictícia aprovada; conferir atualização do Hub, nova entrada direta, sessão nativa previamente aberta e ação subsequente. Expiração de JWT/cookie local precisa ser testada no respectivo servidor. O encerramento da identidade central não prova revogação de todas as sessões nativas já emitidas.
5. Verificar registro histórico, busca, retorno ao Portal, saída e repetição sem duplicidade. Não apagar históricos/evidências.
6. Registrar o aceite institucional separado do resultado técnico, com responsável, data (DD/MM/AAAA), escopo e referência da evidência. Não anexar segredos, dados pessoais desnecessários nem cópias dos bancos. A interface do Master oferece roteiro consultivo, não registra aceites automaticamente.

## Matriz dos perfis (teste institucional)
| Perfil | Ação positiva autorizada | Negativa obrigatória |
| --- | --- | --- |
| Master | Consultar catálogo e matriz de instituições, liberar/revogar em fixture | Alteração de concessão de origem divergente; rejeição após perda do papel |
| Administrador institucional | Gerir usuários e módulos autorizados da própria instituição | Gerir Master ou outra instituição; liberar recurso fora do limite |
| Gestor/coordenador | Consultar atribuições e recursos da unidade | Atribuições de outra organização e administração global |
| Professor | Consultar turmas, tarefas e Agenda de seu vínculo | Acessar dados de turma alheia ou módulo não concedido |
| Revisor/editorial | Trabalhar apenas no fluxo editorial liberado | Acesso a funções/papéis não liberados |
| Técnico/operador | Operar atendimento, repositório, patrimônio ou fila na unidade liberada | Administrar organização alheia ou funções não concedidas |
| Aluno/colaborador/consulta | Consultar exclusivamente atividades, registros e indicadores próprios | Acesso à administração, a registros de outro usuário ou a operações de escrita sem autorização |
| Sem vínculo / revogado / anônimo | Portal informa falta de permissão, sem dados operacionais | URL direta, API, retorno via cache, token inválido não liberam registros |

## Matriz de evidências por componente
Os GETs abaixo são derivados dos consumidores existentes nos repositórios. O teste usa somente dois cenários: nenhum token/cookie e um JWT sintético inválido. HTTP 401/403 comprova negação dessa chamada; outros códigos são inconclusivos ou não confirmados. Não lê o corpo da resposta. Não envia qualquer credencial real, não emite sessões de produção, não chama métodos de escrita. Este teste não substitui a homologação dos papéis legítimos.

| Componente | Rota de conferência | Tipo | Aceite legítimo adicional |
| --- | --- | --- | --- |
| Master, Portal, Gestão de usuários | /v1/admin/authorize, /v1/institution/me, /v1/admin/organization-users | central | Master, admin institucional, vínculo individual e matrícula de teste |
| Flow | /v1/flow/context | contexto específico central | Organização, guichê e sessão nativa; revogação durante atendimento |
| Nexus | /v1/nexus/context | contexto específico central | Projeto/tarefa, seleção de organização, sessão local após revogação |
| Agenda | /v1/agenda/access | contexto específico central | Professor, revisora, coordenação e reprodutibilidade |
| Classroom | /v1/access | API nativa Render | Docente/aluno, turma, atividade e escopo da unidade |
| Inventory | /api/v1/context | API nativa | Inventário por organização, leitura/edição/custódia |
| Recepção | /api/context | API nativa | Apoio/portaria, confirmação de saída fictícia, integração opt-in |
| Service Desk | /api/v1/auth/profile e /api/v1/tickets | API nativa | Cliente/técnico/admin; lifecycle de chamado de teste separado de indicadores |
| Display | /api/session | API nativa | Studio privativo; canal/tela entregues separadamente do player público |
| Business | /v1/master-registry | API nativa | Concessão comercial e Portal externo; sem pagamento ou emissão fiscal |
| Analytics | /v1/portal/context | API nativa | Relatórios por instituição; coleta real permanece desativada até aceite |
| Connect | /functions/v1/anna-connect-institutions?mode=governance_context | API dedicada | Contrato específico e controle nativo de origem; não habilitar automaticamente |

## Evidência automatizada e limites
- GitHub Actions executa testes de classificação, metodologia, painel Master em cinco resoluções e negações públicas de 15 rotas (30 chamadas) por execução. Uma indisponibilidade nunca é tratada como negação comprovada.
- A etapa 10 já testou concessões, revogações e sessões Flow/Nexus com dados fictícios, validou Hub Master e entrada Flow em produção. A etapa 11 amplia a confirmação pública às rotas de origem sem alterar permissões.
- Separar evidência desta suíte, funcionamento de painéis consultivos com Master real e homologação de usuários legítimos não-Master.
- Pendências institucionais: aceite com contas autorizadas de cada perfil e cenário de revogação de sessão nativa, primeiro backup real em HD/computador institucional, credencial legada e inventário das dependências, regularização da identidade Master legada. Verificar integrações por instituição e módulos físicos antes de abertura.
- A publicação não declara aceite externo, nem liberação de novos usuários/organizações. O piloto AnnA One continua exclusivo. Sem migração, pagamento ou custo adicional.
