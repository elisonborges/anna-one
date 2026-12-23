# Simulação operacional integrada — AnnA Classroom v0.3.6

Executada em 22/12/2026 às 21:33 BRT, sobre o commit dba4bea (versão publicada). Fixture de PostgreSQL descartável, papel restrito da API e JWTs EdDSA sintéticos. Chromium usa os arquivos reais do Classroom e encaminha as requisições ao servidor HTTP real local; simulam-se apenas sessão/cadastro central, cadastro do dispositivo, concessões e módulos externos. Nenhuma credencial, instituição ou aluno real foi alterado.

## Resultado

10 fases aprovadas; 130 requisições encaminhadas pela interface ao backend e 61 chamadas HTTP diretas adicionais durante a simulação. Banco sintético ao fim: 3 turmas, 2 alunos, 2 matrículas, 2 atribuições, 2 vínculos de conta, 2 aulas, 5 atividades, 2 entregas, 2 avaliações liberadas, 1 material e 1 aviso; 4 ações no histórico de avisos.

1. Identidade central e habilitação: não verificado, sem concessão e sem matrícula negados.
2. Organização: criação, alternância institucional e matrícula, sem vazamento entre unidades.
3. Vínculos e aulas: professor limitado à disciplina; conta individual e duplicidade negada.
4. Distribuição: texto, snapshot de quiz EduPlay e links oficiais LabPC/Projetos; rascunho oculto, publicação controlada pelo administrador.
5. Entregas: texto e quiz enviados; gabarito oculto, duplicidade, prazo vencido e entrega de outra turma rejeitados.
6. Avaliação: rubrica 60/40, nota textual 90, sugestão quiz 100, liberação, revisão para 94 preservando a nota anterior até nova liberação.
7. Biblioteca: criação, encaminhamento, liberação, consulta por matrícula, retirada e histórico.
8. Connect/Display: Master habilitou unidade fictícia, administrador programou e retirou aviso; feed limitado a modelo, data, hora e validade. Código do widget publicado validou formatação e expiração.
9. Revogação: retirada de atividade preservou recibo; revogação de conta, vínculo docente e concessão central bloqueou acesso, sem apagar histórico.
10. Saída: interface encerrou sessão simulada e encaminhou ao Portal.

## Repetição
O teste `api/full-flow-simulation.test.mjs` usa apenas `CLASSROOM_TEST_DATABASE_URL` em 127.0.0.1 e exige o banco base `classroom_test`. Com Playwright instalado, servidor estático local 8080 e PostgreSQL de testes, executar `node --test --test-concurrency=1 full-flow-simulation.test.mjs` dentro de api. Opcional: `CLASSROOM_SIM_OUTPUT` define pasta de evidências, `CLASSROOM_DISPLAY_WIDGET_PATH` aponta para a cópia conferida do widget publicado. Sem variáveis e sem banco de teste, a suíte não se conecta à produção.

**Produção conferida após a simulação:** API saudável v0.3.6, 4 instituições reais existentes, todas as tabelas operacionais Classroom verificadas com a mesma contagem zero. Nenhum aviso ativo criado. Cadastro/verificação de e-mail real, sessão de estudante real, integração das origens em seu ambiente e tela física ainda exigem homologação institucional. O recibo e o painel de avisos mostram oportunidade de melhor distribuir a largura do conteúdo, especialmente no desktop; não é falha funcional.
