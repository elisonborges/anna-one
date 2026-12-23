# AnnA Classroom — guia operacional v0.3.6
**Ecossistema AnnA One · 22/12/2026**

## 1. Entrada e perfis
1. Entre pelo [Portal AnnA One](https://annaone.com.br/app/) com a conta central. O cadastro de usuários, recuperação de senha, atribuição de organizações e autorização de módulo são realizados no Portal, nunca no Classroom.
2. No Hub, abra AnnA Classroom ou use o [acesso oficial](https://annaone.com.br/app/classroom-acesso.html). O painel valida novamente identidade e permissão no servidor.
3. Se houver múltiplas organizações autorizadas, selecione a instituição/unidade no cabeçalho. A troca revalida a autorização e limpa os dados da visualização anterior.
4. Master tem visão global das instituições ativas. Administrador institucional opera apenas nas organizações liberadas. Professor trabalha apenas nas suas atribuições ativas de turma e disciplina. Estudante vinculado consulta exclusivamente seus dados e as atividades e materiais publicados para sua matrícula.

## 2. Preparação institucional
- Master: libere o módulo Turmas e Alunos/Classroom para a instituição e os usuários necessários pelo Portal. Não conceda acesso indiscriminado.
- Administrador: em **Turmas**, cadastre a turma e o ano letivo, cadastre o estudante e vincule a matrícula.
- Em **Atribuições docentes**, selecione um professor existente no cadastro central, a turma e disciplina. Revogar não apaga aula ou histórico; reativar exige que o professor ainda esteja autorizado.
- Em **Acesso estudantes**, vincule a matrícula a uma conta central individual elegível (perfil operacional Técnico restrito na estrutura atual). Não utilize conta compartilhada, Master ou conta de outra instituição. A revogação preserva entregas e históricos.

## 3. Aula e atividade
- Docente: em **Aulas**, selecione uma atribuição ativa e registre título e descrição. Administrador também pode criar aula institucional.
- Em **Atividades**, escolha a aula, título, orientações e prazo opcional no horário de Brasília. A atividade começa indisponível para o aluno.
- Para quizzes, use **Compartilhar no Classroom** no GameLab/EduPlay e confirme a sessão central na janela autorizada quando necessário. O Classroom copia um snapshot, não sincroniza o gabarito/resultado em tempo real. Para LabPC e Projetos Escolares, use **Vincular atividade de outro módulo** e somente URL oficial; o outro módulo mantém sua própria autorização.
- Administrador/Master deve liberar explicitamente a atividade ao estudante. Retirar impede novas entregas e mantém as já recebidas.
- Estudante: **Minhas atividades** lista as atividades liberadas de suas turmas. Responda texto ou quiz; o servidor confere prazo, identidade, matrícula e impede duplicidade. Não edite uma entrega já registrada.

## 4. Correções
- Professor responsável abre **Correções** e define até dez critérios inteiros, distintos, somando 100 pontos. Após início da correção, a rubrica torna-se bloqueada.
- Escolha uma entrega autorizada, atribua pontuação por critério e escreva a devolutiva. Para quizzes há sugestão calculada, nunca publicação automática.
- Salve a correção e encaminhe para liberação. Administração pode devolver para ajuste, liberar ou reabrir com motivo e histórico. Uma revisão reaberta mantém a nota oficial anterior até nova liberação.
- Estudante consulta exclusivamente sua nota e devolutiva liberada em **Minhas entregas**; rascunhos, gabaritos e dados de colegas não são exibidos.

## 5. Biblioteca
- **Biblioteca**: escolha turma e disciplina, cadastre texto ou referência HTTPS (link, e-book ou vídeo). Não há upload binário; não use credenciais e não coloque informações individuais nos materiais.
- Professor salva/edita rascunho e encaminha à administração. Master/administrador publica, devolve ou retira. Material publicado não é editável diretamente; crie outro registro para conteúdo revisado. Histórico é preservado.
- Estudante: **Meus materiais** mostra somente itens publicados de suas turmas; use pesquisa e páginas, leia textos e abra links.

## 6. Avisos opcionais
- Master habilita **Avisos nas telas** por unidade, depois de o módulo estar concedido. Nenhum aviso é enviado automaticamente.
- No Studio Display, selecione uma tela empresarial vinculada e copie o endereço de agendamento gerado (identificadores, não chave). Cole no Classroom ou informe canal e tela.
- Escolha unidade ou turma, atividade liberada quando aplicável, modelo fixo, data/hora e início/fim de até 31 dias. Confira a prévia e confirme. O Connect usa a faixa institucional AGENDA do Display, com prioridade para avisos Agenda e validade curta.
- Retirada, expiração, geração desativada e perda de autorização removem avisos. Não há título livre, nomes, notas, frequência ou documentos na tela. Janela autorizada não comprova exibição física.

## 7. Encerramento, segurança e suporte
Use **Sair** para encerrar a sessão central. Em computador compartilhado não deixe a sessão aberta. Não copie tokens/chaves nem exporte registros para destinatários não autorizados. Consultas/exportações listam registros carregados, não um backup completo.

Problemas: verifique instituição selecionada, liberação do módulo e atribuição/matrícula. Sessão expirada: reentre pelo Portal. Se o módulo negar acesso, consulte o administrador/Master; não tente cadastro independente. A integração opcional Display pode ficar desativada sem impedir atividades. Diário de Classe permanece na Agenda.

## 8. Homologação institucional
A validação técnica usa dados fictícios isolados e não comprova piloto real. Antes de disponibilização geral, testar um professor e um estudante de conta real restrita em instituição autorizada: cadastro central, atribuição, atividade textual/quiz, publicação, entrega única e prazo, rubrica, liberação, recibo, biblioteca e revogação. Testar uma segunda unidade sem acesso. Confirmar tela física com autorização. Registre evidências sem dados pessoais. O subdomínio direto e o inventário de privilégios do Worker central são pendências técnicas; não afetam o acesso oficial pelo Portal.
