# AnnA Nexus | Manual do usuário e do administrador
**AnnA One — Tecnologia e Educação Juntas**  
**Edição de referência:** v0.2.0 · 22/12/2026  
**Aplicação:** [nexus.annaone.com.br](https://nexus.annaone.com.br) · [Acesso institucional pelo Portal AnnA One](https://annaone.com.br/app/nexus-acesso.html)

> Este manual descreve a operação implementada e o fluxo correto de uso. A publicação técnica não equivale à homologação com usuários e contas reais. Os recursos das versões v0.1.92 e v0.1.93 estão publicados e tecnicamente validados. A consulta autenticada Business–Nexus com contas reais permanece pendente. Consulte o checklist de homologação antes de adotar o Nexus em ambientes de uso definitivo.

## 1. Finalidade e estrutura

O AnnA Nexus organiza projetos, equipes, atividades, prazos e produção com responsabilidades definidas. Permite planejamento, execução, acompanhamento, registro de impedimentos, conferência, validação e relatórios gerenciais. Não substitui o Portal AnnA One na gestão das identidades; não exige instalação, conta ou senha independente.

Existem dois tipos de card:

- **Projeto:** organiza tarefas, subtarefas, etapas do quadro Kanban, cronograma, atribuições, anexos, pendências e validação.
- **Produção:** acompanha trabalho quantitativo com meta, unidade, prazo, registros e critérios de qualidade. Os resultados são sempre calculados na unidade da própria produção; não se somam peças, quilos e outras unidades diferentes.

Cada organização possui seu próprio espaço. Uma mesma pessoa pode ter vínculos em mais de uma organização e nunca precisa copiar projetos para mudar de contexto.

## 2. Fluxo geral de operação

```text
PORTAL ANNA ONE
  └─ Autenticação, cadastro, e-mail verificado e liberação do Nexus
      └─ AnnA Nexus
          └─ Seleção da organização autorizada e perfil efetivo
              ├─ Master / Administrador
              │   ├─ Administração e sincronização da equipe
              │   ├─ Designação de gestores e configuração de capacidade
              │   ├─ Acompanhamento de projetos e produções autorizados
              │   ├─ Aprovações, decisões, histórico e relatórios
              │   └─ Gerenciamento de permissões operacionais
              ├─ Gestor
              │   ├─ Criação do card e definição da equipe
              │   ├─ Projeto → tarefas, subtarefas, Gantt, recorrências
              │   ├─ Produção → meta, turno, equipe, qualidade, retrabalho
              │   ├─ Consulta de capacidade e estimativas
              │   └─ Conferência → solicitação de conclusão
              ├─ Membro
              │   ├─ Minhas tarefas e subtarefas
              │   ├─ Execução, comentários e impedimentos autorizados
              │   └─ Solicitação de reabertura, caso necessário
              ├─ Operador / Conferente (papéis do card de produção)
              │   ├─ Registro ou conferência da produção, conforme função
              │   └─ Histórico e acompanhamento permitido
              └─ Convidado / Acompanhamento
                  └─ Consulta dos cards permitidos, sem edição
                          ↓
          Execução → impedimentos e providências → conferência
                          ↓
          Aprovação/validação autorizada → histórico → relatórios
                          ↓
          Sair ou voltar ao Portal
```

## 3. Primeiro acesso, identidade e troca de organização

1. Abra o Portal AnnA One e autentique-se com sua conta já cadastrada.
2. Se for seu primeiro acesso, faça o cadastro ou recupere a senha exclusivamente pelo Portal. Confirme o endereço de e-mail.
3. O Master ou responsável institucional deve vincular o usuário à organização correta e liberar o módulo e o perfil correspondente.
4. Acesse o Nexus por **Acessar pelo Portal AnnA One** ou pelo atalho do módulo no Portal.
5. No seletor de organizações, escolha a empresa/instituição em que vai atuar. O sistema mostra apenas ambientes autorizados; confirme sempre o nome antes de criar ou editar.
6. Se houver convite, use o mesmo e-mail verificado para o qual ele foi emitido. O link operacional não concede acesso institucional.
7. Se a sessão expirar, volte ao Portal para autenticar novamente; não compartilhe credenciais. Para mudar de conta, utilize a troca de conta do Portal.
8. Para encerrar, use **Sair**. Em dispositivos compartilhados, encerre a sessão também no Portal antes de sair.

**Só o Portal autentica e cadastra.** O vínculo operacional Nexus é separado da autorização central. Um convite ou associação antiga não libera o módulo. A troca de organização limpa o painel anterior e carrega apenas os dados do ambiente escolhido. Se a autorização não puder ser verificada, o acesso protegido não deve prosseguir.

## 4. Perfis e responsabilidades

| Perfil | Escopo e ações esperadas |
|---|---|
| Master | Gestão global dos ambientes ativos vinculados no Portal. Seleciona a instituição e administra o Nexus no contexto escolhido; não mistura dados entre organizações. |
| Administrador (admin) | Gestão institucional dentro da organização autorizada: usuários/vínculos operacionais, sincronização, designação e troca de gestores, capacidade semanal, visibilidade dos cards, relatórios, decisões de encerramento e reabertura, exclusão lógica quando permitida. |
| Gestor (manager) | Cria projetos e produções e exerce gestão apenas sobre os cards sob sua responsabilidade. Planeja tarefas, equipe, prazos, modelos, recorrências, Gantt, estimativas, qualidade, aprovações da produção e solicita validação de projetos. Relatórios limitados ao seu escopo de gestão. |
| Membro (member) | Consulta os projetos visíveis e executa atividades que lhe foram atribuídas; acompanha suas tarefas/subtarefas, histórico, calendário, notificações e suas solicitações. Não possui painel administrativo e relatórios gerenciais. |
| Operador de produção | Função local do card: registra produção e impedimentos conforme configuração; classifica qualidade quando essa responsabilidade estiver atribuída ao operador. Não confere como inspetor nem aprova como gestor sem a função correspondente. |
| Conferente (inspector) | Função local do card: realiza a classificação de qualidade quando o card atribui a conferência a esse perfil. Acesso limitado ao card e não aos indicadores gerenciais da organização. |
| Acompanhamento (viewer) | Consulta o card de produção atribuído. Não autoriza registros, conferências ou decisões gerenciais. |
| Convidado (guest) | Consulta os projetos/cards aos quais foi associado, calendário e avisos relacionados permitidos; não dispõe dos painéis internos, Minha equipe, relatórios ou solicitações internas. |

Os papéis de operador, conferente e acompanhamento não são níveis de acesso global; são funções em um card de produção. O perfil local efetivo nunca pode ultrapassar o que foi concedido pelo Portal. O gestor de um projeto não obtém automaticamente o direito de gerir outros projetos.

O menu lateral apresenta cada função conforme a autorização atual. Em celulares, use **Abrir menu de navegação** ou a barra inferior para acessar as áreas disponíveis. A interface dispõe de seleção de tema e adapta o layout ao tamanho da tela. Um botão oculto não é garantia isolada de segurança: o servidor também precisa validar a operação.

## 5. Preparação da organização pelo administrador/Master

Antes de iniciar o uso:

- Confirme se a instituição correta está ativa no Portal e se o módulo Nexus está disponível.
- Libere apenas o perfil necessário a cada pessoa; use membro para execução e gestor para quem realmente gerencia projetos.
- Em **Minha equipe → Equipe autorizada → Sincronizar equipe do Portal**, traga os vínculos já liberados centralmente. A sincronização não cria contas no Portal, não eleva perfis e não reativa suspensões.
- Confira os integrantes existentes e seu estado. Usuário sem e-mail confirmado ou sem permissão central precisa ter a situação resolvida no Portal antes de receber atribuições.
- Se desejar, configure em **Minha equipe → Identidade do cliente** o nome exibido e a logomarca autorizada. Preserve a identificação AnnA Nexus.
- Defina os gestores dos projetos. Para capacidade, preencha as horas semanais por integrante conforme a realidade da equipe, não por estimativa arbitrária.
- Crie cards de teste com nomes explícitos antes de cadastrar atividades reais. Não use dados de alunos, terceiros ou documentos sensíveis nos testes.

### 5.1 Convites e associação de colaboradores

O Nexus pode associar colaboradores a um projeto restrito ou card de produção por e-mail. Para um usuário já ativo e autorizado na organização, a associação ao card pode ser imediata. Para novo vínculo operacional, o convite individual é válido por sete dias, de uso único, e exige autenticação pelo Portal com a conta convidada e autorizada.

Em **Minha equipe**, o administrador pode gerenciar os convites da organização. No próprio projeto, abra **Equipe deste card** ou, na produção, **Equipe**. Atribua o colaborador pelo e-mail, escolha a função disponível e, quando o card exigir meta individual, informe a cota adequada.

Após o envio, confira o retorno do sistema. Uma falha de e-mail não significa que uma associação operacional legítima tenha sido desfeita. Utilize o link individual para compartilhamento manual somente com o destinatário correto. Não publique links de convite em grupos abertos. Caso o usuário tenha sido suspenso ou perdido autorização central, não tente contornar a restrição com um novo convite.

Remover um integrante do card não apaga seus registros anteriores nem exclui sua conta central. Para indisponibilizar o módulo, revogar a autorização institucional ou alterar um perfil superior, use os mecanismos do Portal.

## 6. Visão geral e navegação

**Visão geral** é a área de acompanhamento executivo, quando disponível ao perfil. Mostra projetos, tarefas em aberto, em andamento, concluídas, atividades que exigem atenção, atrasos e subtarefas. Escolha o projeto e o período nos filtros, consulte os gráficos, e abra os cards para detalhes. O gestor interpreta os indicadores sempre dentro de seu escopo. O membro possui uma área de atividades atribuídas; o convidado não possui painel gerencial.

- **Projetos:** criação, organização, acompanhamento e cards de produção.
- **Calendário:** consulta dos prazos operacionais das tarefas e subtarefas acessíveis.
- **Minhas tarefas:** lista pessoal, subtarefas e produções atribuídas.
- **Minha equipe:** administração/gestão de colaboradores e capacidade, conforme perfil.
- **Solicitações e Aprovações:** validações e reaberturas; para membros, Minhas solicitações.
- **Relatórios:** indicadores gerenciais e exportação, conforme escopo de autorização.
- **Notificações:** avisos da conta, relacionados à organização em uso.

## 7. Gestão de projetos

### 7.1 Criar e personalizar

1. Acesse **Projetos → Novo projeto**.
2. Informe nome e descrição objetiva, selecione a cor e, caso aplicável, o modelo inicial.
3. O administrador pode designar um gestor responsável; o gestor que cria o projeto assume sua gestão automaticamente.
4. Salve e abra o novo card.
5. Em edição/personalização, escolha a visibilidade: todos os membros da organização ou somente participantes autorizados e gestores. Os projetos criados a partir de modelos reutilizados começam restritos.
6. Quando for restrito, adicione os participantes antes de lhes delegar tarefas; a atribuição deve respeitar o acesso ao card.
7. O administrador ou gestor responsável pode organizar a estrutura de suas atividades. Utilize a alça dos cards onde disponível para reordená-los.

### 7.2 Criar e acompanhar tarefas

Dentro do card, use **Nova tarefa** e preencha:

- Nome e descrição do que precisa ser entregue.
- Um ou mais responsáveis autorizados, prioridade, prazo operacional e etiquetas disponíveis.
- Etapa no quadro Kanban: **A fazer**, **Em andamento** ou **Concluído**.
- Campos de tratamento: situação, trabalho já realizado, pendências e próxima ação.

Uma **etapa Kanban** informa o andamento; a **situação de tratamento** explica o estado do tratamento (pendente, em análise, em execução, aguardando retorno, bloqueada ou resolvida). Registre as duas de maneira coerente. Não marque como concluída uma entrega que ainda possui trabalho pendente.

O gestor organiza o plano; os responsáveis executam somente atividades para as quais têm atribuição e autorização. O membro pode atualizar a execução e comentários de suas tarefas, não substituir as decisões de gestão. O quadro aceita movimentação e ordenação conforme permissões. Se a atividade estiver pausada ou o projeto em validação/concluído, observe as restrições exibidas.

### 7.3 Subtarefas, comentários e anexos

Na edição da tarefa, use as abas **Detalhes**, **Subtarefas**, **Comentários** e **Anexos**.

- Para criar uma subtarefa, informe título, responsáveis, prazo e prioridade; clique **Adicionar subtarefa**. Consulte seu progresso independentemente da tarefa principal.
- Nos comentários, registre o andamento e mencione apenas integrantes relevantes e autorizados. Não coloque credenciais ou dados pessoais desnecessários.
- Nos anexos, são aceitos PDF, PNG, JPG, WebP e TXT, até 256 KB por arquivo e no máximo doze anexos por tarefa. Arquivos maiores exigem solução de armazenamento dedicada. Os anexos são privados; não os encaminhe sem autorização.

### 7.4 Impedimentos, pausa, arquivamento e conclusão

- Informe o motivo da pendência e a próxima ação; o acompanhamento executivo sinaliza atividades bloqueadas ou aguardando retorno.
- Use **Pausar projeto/tarefa** quando disponível e registre a justificativa solicitada. Retome quando o impedimento for resolvido. O tempo pendente é medido a partir do histórico de pausas e não representa horas efetivamente trabalhadas.
- **Arquivar** retira uma tarefa do quadro ativo preservando o histórico; restaure pelo fluxo de tarefas arquivadas quando autorizado. A exclusão lógica é exclusiva do administrador, não a remoção física do banco.
- Uma tarefa concluída não deve ser reaberta diretamente por um colaborador. Utilize **Solicitar reabertura**, informe motivo e aguarde decisão de um responsável autorizado.
- Para concluir o projeto, o gestor usa **Conferir conclusão → Enviar para validação**. Conclua tarefas e subtarefas, resolva bloqueios, retome pausas e confirme entregas, testes, documentação/anexos, comunicação e ausência de pendências sem encaminhamento.
- O administrador confirma conclusão ou devolve para ajustes, com justificativa quando exigida. Uma reabertura administrativa também exige justificativa. As decisões ficam registradas no histórico.

## 8. Cronograma Gantt

Em **Projetos → Abrir projeto → Cronograma Gantt**:

1. Selecione uma tarefa existente.
2. Informe início e fim planejados; para entrega pontual, marque como **Marco**.
3. Escolha predecessoras já planejadas, quando houver dependências término–início.
4. Clique **Salvar planejamento**, verifique o gráfico, conflitos de datas e caminho crítico.
5. Ajuste o planejamento antes de redistribuir responsabilidades; consulte também **Calendário** para os prazos operacionais.

O caminho crítico e a folga são estimados pelo método CPM em dias corridos, não um calendário de trabalho. Marcos têm duração zero. O início/fim planejado não altera automaticamente o prazo operacional da tarefa. Alertas de conflito ou predecessora pendente não bloqueiam sozinhos a execução. Limite de 200 tarefas ativas e doze predecessoras por tarefa; vínculos cíclicos, referências a outro projeto e tarefas arquivadas/excluídas são recusados.

Gestor responsável e administrador editam quando o projeto está ativo; demais participantes autorizados consultam, e projetos pausados, em validação ou concluídos ficam em modo de consulta. **Retirar do cronograma** não exclui a tarefa. Remova antes dependências que usavam a atividade como predecessora.

## 9. Modelos reutilizáveis e recorrência

### Modelos

Abra **Projetos → Abrir projeto → Modelos e recorrências → Salvar como modelo**. Informe um nome preciso; por exemplo, "Planejamento de evento mensal". O modelo copia os títulos, prioridades e etiquetas de uma a 200 tarefas ativas, não os dados de execução, pessoas, prazos, descrições, anexos, cronogramas ou recorrências.

Em **Projetos → Meus modelos**, o gestor consulta seus modelos e os administradores podem gerenciar os da organização. Desativar ou reativar não altera projetos já criados. Em **Novo projeto**, selecione o modelo inicial; as tarefas serão criadas a fazer, sem responsáveis e sem prazos. Configure a equipe e os prazos antes de usar.

### Recorrências

No mesmo painel, selecione a atividade de referência, a frequência diária/semanal/mensal e a próxima data. Salve a regra, acompanhe sua última execução e desative se não for mais necessária. A nova tarefa recebe título, descrição, prioridade e etiquetas da referência; não herda responsáveis ou subtarefas. Atribua a equipe normalmente.

O administrador/gestor responsável pode usar **Processar regras vencidas**. Até vinte regras por projeto. Datas mensais seguem o dia âncora e, em meses curtos, o último dia do mês. Nenhuma tarefa nova será gerada em projeto pausado, encerrado ou sem autorização válida. A execução automática depende do serviço gratuito estar ativo; não existe garantia de horário durante hibernação. Ocorrências perdidas são consolidadas em uma geração, evitando uma fila retroativa e duplicações. A desativação preserva as tarefas anteriores.

## 10. Minha equipe e capacidade

Acesse **Minha equipe → Gerenciar colaboradores dos projetos** para revisar a participação. Escolha o projeto ou produção e associe os integrantes autorizados; estas alterações não excluem a conta geral.

Para planejamento de capacidade:

1. Acesse **Minha equipe → Capacidade e carga**.
2. Selecione uma semana de segunda a domingo; use Anterior, Atual ou Próxima.
3. Administrador/Master informa a capacidade semanal em horas, de 0 a 168. Deixe vazio para "não definido": não presuma disponibilidade se faltam dados.
4. Gestor abre **Estimativas de tarefas e subtarefas**, informa esforço próprio de cada atividade que gere e busca lacunas de data, estimativa ou responsável válido.
5. Analise os colaboradores com sobrecarga e próximos ao limite. Abra as atividades e ajuste a distribuição conforme responsabilidade e autorização, sem reatribuição automática.

Uma tarefa com planejamento Gantt distribui seu esforço proporcionalmente em dias corridos; sem cronograma, usa o prazo operacional, e as subtarefas usam seus próprios prazos. O esforço de vários responsáveis é dividido igualmente. Não some o esforço próprio de uma tarefa com o mesmo esforço contado nas subtarefas. Projetos encerrados/em validação e atividades pausadas, anteriores à semana ou sem data/estimativa são identificados separadamente. O alerta de proximidade começa a 80%; sobrecarga corresponde ao esforço acima da capacidade. Não é ponto eletrônico nem registro de horas trabalhadas. O gestor vê apenas sua parte da carga, e não uma disponibilidade total garantida.

## 11. Gestão de produção

### 11.1 Criação do card de produção

Em **Projetos → Produções**, crie uma produção, informe o nome, a meta, unidade, prazo e tipo de meta (coletiva ou individual). Se necessário, configure:

- Aprovação obrigatória do gestor antes de contabilizar o lançamento.
- Controle da qualidade pelo operador ou conferente.
- Até oito turnos nomeados e seus horários.
- Operadores, conferentes e pessoas de acompanhamento em **Equipe**; nas metas individuais, defina a meta de cada integrante conforme o planejamento.

O card de produção é restrito. A equipe deve ter autorização central e estar vinculada ao card. Não misture unidades de produção nem altere histórico para atingir a meta.

### 11.2 Operação diária

1. O usuário acessa **Minhas tarefas → Minhas produções atribuídas** ou abre o card permitido.
2. Na aba **Produção**, selecione data operacional, turno, quantidade e demais informações solicitadas. A quantidade admite até três casas decimais.
3. Caso seja responsável pela qualidade, informe os valores aprovados, rejeitados e enviados a retrabalho. A soma corresponde à produção bruta.
4. Se houver conferência ou aprovação, aguarde o procedimento correspondente. Um lançamento ainda pendente não deve ser interpretado como meta efetivamente alcançada.
5. Registre o impedimento separadamente se não for possível produzir; informe o motivo e a providência necessária.
6. Consulte seu histórico. Em caso de erro, solicite correção pelo gestor responsável; não crie registros duplicados.

### 11.3 Conferência, aprovação e correção

O conferente autorizado classifica lançamentos pendentes de conferência, conforme a configuração do card. Quando a aprovação gerencial estiver ativa, o gestor aprova ou rejeita o lançamento; a aprovação corresponde à quantidade elegível para a meta. Rejeições justificadas e correções preservam o histórico.

### 11.4 Indicadores de qualidade, alertas e retrabalho

Em **Projetos → Abrir produção → Indicadores**:

- Escolha 7, 30 ou 90 dias. Examine a base classificada, aprovação original, rendimento final, rejeição, retrabalho e filas.
- Primeira passagem = quantidade originalmente aprovada / base classificada contabilizada.
- Rendimento final = (aprovação original + recuperação de retrabalho) / mesma base.
- Rejeição final = (rejeição original + rejeição após retrabalho) / mesma base.
- Taxa de retrabalho = quantidade originalmente encaminhada a retrabalho / mesma base.
- Registros aguardando conferência, aprovação ou rejeitados pelo gestor ficam separados. Sem base classificada ou com qualidade desativada, não há taxa correspondente.
- O gestor responsável ou administrador pode configurar alertas de rejeição final, retrabalho ou idade da pendência. Limites não são presumidos nem ativados automaticamente. Os alertas são informativos no painel, não e-mails/mensagens automáticas nem alterações na meta.
- Na **Fila de retrabalho**, registre o resultado aprovado, rejeitado e observações. A soma não pode exceder o saldo. A recuperação integra o realizado uma única vez. O saldo geral independe do período filtrado e exibe até cento primeiras pendências.

Os registros e correções ficam no histórico. O banco bloqueia duplicações, saldo excedido ou correções que reduzam o saldo abaixo do retrabalho já processado.

## 12. Calendário, indicadores e relatórios

No **Calendário**, examine os prazos das atividades autorizadas e escolha o período/mês desejado. As datas operacionais são complementares ao cronograma, que usa as datas planejadas.

Em **Relatórios**, o administrador consulta registros da organização e o gestor, apenas dos projetos que administra. Examine projetos, pendências, tarefas, carga, subtarefas, validações, pausas e impedimentos. Os indicadores de produção seguem a unidade de cada card.

**Exportação v0.1.92 (validar versão publicada):**
1. Abra **Relatórios**.
2. Escolha projeto/produção ou todos os do escopo, e período de 7, 30 ou 90 dias.
3. Baixe **PDF** para leitura gerencial resumida ou **Excel** para análise detalhada por abas.
4. O arquivo é gerado a partir do escopo autorizado, com data da geração, critérios e limites de registros. O PDF resume a quantidade de linhas por seção, o Excel contém os detalhes exportáveis. Se houver truncamento, restrinja o filtro antes de nova exportação.
5. Abra o arquivo e confira organização, projeto, período e unidades. Proteja o arquivo em pasta autorizada e compartilhe somente com quem possui permissão para os dados. A exportação CSV geral permanece separada.

## 13. Notificações e preferências

Abra **Notificações**, filtre todas, não lidas, atribuições, menções, prazos, aprovações ou impedimentos. Use **Marcar todas como lidas** quando desejar. Em **Minhas preferências**, configure os eventos desejados por organização e salve.

A opção de e-mail somente funciona quando disponível no serviço e com o e-mail do login verificado. O aceite técnico por Resend não demonstra entrega na caixa de entrada. O administrador pode consultar os registros de tentativa no monitor de envio, se disponíveis. As preferências novas não apagam avisos antigos. Importante: qualidade e retrabalho têm alertas informativos no painel, sem disparos externos automáticos.

## 14. Integração com o ecossistema (escopo v0.1.93)

O Nexus é parte do ecossistema AnnA One e utiliza a identidade central. A integração deve ser verificada por contrato, e não inferida pela presença de links:

- **Connect:** catálogo v0.4.1 publicado, com 26 sistemas e 22 conexões; o registro descreve arquitetura e não comprova operação autenticada. Não pressupõe entrega de eventos ou sincronização operacional.
- **Business:** contrato GET dedicado, somente leitura, reservado ao Master e com revalidação do Portal; Worker atualizado em execução [71](https://github.com/elisonborges/anna-one/actions/runs/50976490998). A consulta com conta real e vínculo comercial permanece pendente. Não implica cobrança automática, edição, faturamento ou transferência de clientes.
- **Analytics:** piloto e telemetria permanecem desabilitados até autorização e configuração explícitas. Não pressupõe coleta de eventos reais ou integração SSO.

Acesso aos demais módulos segue o Portal e suas permissões. Consulte o changelog da versão efetivamente publicada para identificar os contratos disponíveis, destinos ainda não publicados e restrições.

## 15. Rotinas recomendadas por perfil

| Frequência | Administrador/Master | Gestor | Colaborador/produção |
|---|---|---|---|
| Início de uso | Validar identidade, organizar equipe e perfis, homologar ambiente | Definir projeto/produção e regras, responsáveis, metas e prazos | Verificar sua organização e atribuições |
| Diária | Conferir solicitações, falhas de acesso e envio | Acompanhar atividades, impedimentos, qualidade e pendências | Atualizar etapa, registrar execução, produção e impedimentos |
| Semanal | Revisar vínculos, capacidade e riscos | Revisar Gantt, estimativas, sobrecarga, prazos e recorrências | Informar avanços, dados faltantes e problemas |
| Encerramento | Validar ou devolver solicitações; preservar registros | Conferir checklist, pedir validação e gerar relatório | Finalizar entregas e registrar documentação/resultado |
| Mudanças de equipe | Revalidar autorização pelo Portal e revogar o acesso quando necessário | Reorganizar atribuições sem apagar histórico | Confirmar novas atribuições |

## 16. Solução de problemas

| Sintoma | Procedimento seguro |
|---|---|
| Nexus não aparece no Portal | Confirme o vínculo ativo, permissão individual, módulo e perfil no Portal com o administrador/Master. |
| Acesso negado/401/403 | Reautentique pelo Portal e confirme a organização correta. Não use links, parâmetros ou credenciais de outra conta. |
| Convite expirou ou não foi entregue | Verifique o e-mail central e o estado de convite; solicite novo convite autorizado quando necessário. Não compartilhe o token. |
| Não consigo editar o projeto | Confirme se é gestor responsável/admin, se o card está ativo e se o perfil central permanece liberado. |
| Não consigo concluir tarefa/projeto | Revise subtarefas, bloqueios, pausas, atribuições e checklist; siga solicitação e decisão quando aplicável. |
| Recorrência demorou | Verifique próxima data e última tentativa; gestor autorizado pode processar regras vencidas. Serviço gratuito pode hibernar. |
| Carga de trabalho incompleta | Defina capacidade, prazo/planejamento e esforço, veja filtros de atividades pendentes e escopo próprio. |
| Retrabalho excede saldo | Consulte fila e histórico; não repita o mesmo lançamento. Revise a quantidade restante com gestor responsável. |
| Arquivo exportado não contém tudo | Confira projeto/escopo, período, avisos de limite e formato. Use Excel para detalhes e restrinja filtros. |

## 17. Proteção dos dados e operação assistida

- Mantenha a identidade no Portal, com verificação de e-mail e autenticação individual. Conceda o menor perfil e acesso necessários.
- Não compartilhe tokens de convite, cookies, senhas, links privados, anexos, relatórios ou informações de clientes com pessoas não autorizadas.
- A organização selecionada é um contexto técnico separado. Evite copiar dados entre instituições; valide o contexto visual antes de salvar.
- Preserve históricos e use arquivamento/reabertura/correção conforme os fluxos auditáveis. Não altere diretamente o banco de dados para ajustar números operacionais.
- A aplicação está no ambiente de infraestrutura gratuita existente. Automação em background tem limitação de hibernação, e notificações dependem da disponibilidade e da autorização central; não considere tarefas críticas com horário rígido garantidas.
- Falha de diretorio, perda de autorização ou alteração de e-mail deve bloquear operações que dependem dessa permissão. Verifique a situação no Portal antes de repetir.
- Antes de liberar a operação definitiva, execute a homologação real com contas verificadas, instituições distintas, usuários em cada papel e testes de produção/e-mail com dados sintéticos autorizados.

**Fim do manual.** Para verificar a implantação e registrar pendências reais, use o documento `AnnA_Nexus_Homologacao_v0.2.0.md`.


## Complemento operacional — v0.2.1 e v0.2.2 (29/12/2026)
As decisões de reunião do AnnA Meet podem ser encaminhadas a um projeto Nexus ativo da organização piloto AnnA One, por anfitrião com autorização central em ambos os módulos e perfil Nexus de gestor responsável ou administrador. No histórico da sala Meet, abra **Decisões e tarefas · Nexus**, consulte projetos e, se houver projeto elegível, informe título, descrição, prioridade e prazo opcional. Confirme o envio; a tarefa inicia sem responsável. Repetição da mesma decisão não duplica tarefa. Sem projeto elegível, não é possível criar tarefa. Não compartilha participantes, conversas, convites ou credenciais; Connect ainda não entrega eventos automaticamente.

Em 29/12/2026, o acesso Master pelo Portal e a consulta real de Nexus/Connect no Meet foram confirmados, após corrigir o destinatário de JWT no Render para a origem oficial do provedor. Não foram criadas tarefas reais. A criação e a deduplicação foram verificadas em ambiente isolado; a validação real de uma tarefa permanece dependente de projeto autorizado. O login permanece exclusivo do Portal, sem retirada das verificações de assinatura, emissor, destinatário, validade ou permissões.
