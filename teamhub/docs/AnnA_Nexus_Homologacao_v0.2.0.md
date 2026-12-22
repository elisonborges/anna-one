# AnnA Nexus — Roteiro de homologação e liberação v0.2.0

**Finalidade:** aceitar o módulo de forma verificável, sem confundir testes automatizados com validação por usuários reais. Complementa o Manual do Usuário v0.2.0.

## 1. Critérios de aceite e evidências

- P0: segurança, integridade, isolamento das organizações, autenticação, fluxos essenciais, indisponibilidade ou perda de dados. Qualquer falha bloqueia o aceite.
- P1: comportamento funcional e usabilidade. Corrigir ou registrar formalmente a pendência sem risco de segurança/dados.
- P2: aprimoramento não bloqueante.
- Estados: NÃO EXECUTADO, APROVADO, REPROVADO, BLOQUEADO, NÃO APLICÁVEL (justificar).
- Cada execução registra ambiente, versão/commit, perfil, organização, horário, resultado observado e evidência (captura sem dados sensíveis, saída de teste ou log redigido). Não registrar tokens, cookies, senhas, e-mails de terceiros, arquivos reais nem dados pessoais.
- Não aprovar um cenário apenas pela presença do código ou pela existência do endpoint.
- O aceite técnico e a publicação não substituem aceite operacional por usuários reais.

## 2. Ambientes e contas

Executar primeiro em ambiente isolado com dados fictícios. Na produção, priorizar operações de leitura e fluxos controlados com conta/organização de teste explicitamente autorizadas, sem alterar projetos ou usuários reais. Se não houver conta real para determinado perfil, registrar BLOQUEADO. Não criar contas, enviar convites reais nem modificar permissões da organização em uso sem autorização adequada.

| Conta | Contexto de teste |
|---|---|
| Master | Acesso central aos módulos e concessões |
| Administrador | Organização A, controle de equipe, projetos e configurações permitidas |
| Gestor | Organização A, projetos geridos e tarefas de sua equipe |
| Operador/colaborador | Organização A, atribuições liberadas |
| Conferente | Organização A, fila de conferência/permissões específicas |
| Convidado (guest) | Organização A, projeto compartilhado e escopo reduzido |
| Operador multi-organização | A e B, seleção de organização e troca de contexto |
| Usuário não autorizado | Sem vínculo em A e/ou sem concessão do módulo Nexus |
| Usuário da organização B | Sem vínculo com projetos privados de A |

Preservar os dados: usar nomes claramente rotulados HOMOLOGAÇÃO quando houver operações de escrita autorizadas. Registrar IDs e arquivar/remover apenas registros fictícios após teste, caso permitido. Não testar alterações destrutivas sobre dados de produção.

## 3. Matriz de homologação operacional

Todo cenário abaixo está **NÃO EXECUTADO em conta real**, até que a evidência correspondente seja preenchida. Os testes automatizados descritos em cada seção podem cobrir parte deles; isso não encerra o aceite manual.

### A. Portal, identidade e isolamento (P0)

| ID | Ação | Resultado esperado |
|---|---|---|
| A01 | Abrir o Nexus sem sessão | Redirecionamento para o Portal central AnnA One; sem login/cadastro paralelo. |
| A02 | Entrar pelo Portal como Master | Nexus acessível conforme concessões centrais; identidade correta. |
| A03 | Entrar como usuário autorizado | Acesso funcional apenas ao escopo concedido. |
| A04 | Tentar acessar sem concessão | Negação contextual; nenhum conteúdo protegido retornado pela API. |
| A05 | Entrar com operador vinculado a A e B | Seleção somente das organizações liberadas; padrão coerente com cadastro. |
| A06 | Trocar organização A por B | Projetos, tarefas, equipe e relatórios são recarregados no novo contexto; nada de A permanece por erro. |
| A07 | Consultar ID de projeto/tarefa de B com sessão de A, pela interface e API | Sem leitura ou modificação cruzada; resposta controlada. |
| A08 | Alterar org_id ou papel no pedido via cliente | O servidor rejeita dados não autorizados; o papel não é decidido pelo cliente. |
| A09 | Revogar a concessão de uma conta fictícia pelo Portal | O acesso deixa de funcionar conforme política e validade da sessão; documentar comportamento. |
| A10 | Sair e reabrir a página protegida; repetir com sessão expirada | Sem reaproveitamento indevido da sessão. |
| A11 | Entrar por link profundo de tarefa válida | Identidade, organização e permissões reavaliadas; link retorna ao destino somente se autorizado. |
| A12 | Abrir token/URL inválido ou expirado | Mensagem orientativa, sem exposição de dados, stack trace ou credenciais. |

### B. Administração, equipe e convite

| ID | Prioridade | Ação e resultado esperado |
|---|---|---|
| B01 | P0 | Administrador lista equipe apenas da organização; operador/convidado não elevam privilégios. |
| B02 | P0 | Master controla concessão do módulo no Portal; Nexus não cria identidade ou vínculo global paralelo. |
| B03 | P0 | Incluir, editar ou desativar colaborador fictício: preservar tarefas, histórico e autoria; nenhum efeito em B. |
| B04 | P1 | Conferir fluxo de convite de teste já autorizado, inclusive expiração/reenvio quando aplicável. Verificar entrega separadamente: presença da integração não garante entrega Resend. |
| B05 | P0 | Tentar atribuir projeto a usuário de outra organização; negar. |
| B06 | P1 | Configurar capacidade de usuário/equipe e indisponibilidade; recalcular painel sem apagar atribuições. |
| B07 | P1 | Conferir filtros, paginação e estados vazios em Minha equipe. |

### C. Projetos, tarefas, subtarefas e Gantt

| ID | Prioridade | Ação e resultado esperado |
|---|---|---|
| C01 | P0 | Criar projeto fictício com responsável, prazos e descrição; persiste e aparece no contexto correto. |
| C02 | P0 | Configurar projeto privado/compartilhado e membresia; somente autorizados veem e modificam conforme papel. |
| C03 | P0 | Gestor administra projeto que gerencia, mas não projeto alheio sem permissão. |
| C04 | P0 | Criar tarefa com responsáveis/colaboradores e prazo; operadores somente alteram campos permitidos. |
| C05 | P0 | Criar e concluir subtarefa, conferir atualização de progresso e contexto pai. |
| C06 | P1 | Alterar prazo, prioridade e estado; conferir cores, filtros, ordenação e contadores. |
| C07 | P1 | Abrir Minhas tarefas e conferir tarefas/subtarefas atribuídas, filtro de projeto e período. |
| C08 | P1 | Abrir o quadro e movimentar tarefa autorizada; reencontrar estado após atualizar a tela. |
| C09 | P1 | Testar dependência e tentativa inválida/cíclica conforme comportamento ofertado; rejeição orientativa onde aplicável. |
| C10 | P1 | Conferir Gantt com data inicial/final, escala, filtros, tarefas sem datas e dependências; sem deslocamento de fuso/data. |
| C11 | P0 | Solicitar conclusão de projeto; administrador aprova/rejeita conforme fluxo; operador não aprova por conta própria. |
| C12 | P0 | Reabrir tarefa/projeto somente com perfil autorizado; manter registros e conferir estado/histórico. |
| C13 | P0 | Tentativa de escrita em projeto de outra organização via API é negada. |
| C14 | P1 | Conferir arquivamento/consulta, navegação e persistência dos filtros. Não apagar projeto real. |
| C15 | P0 | Simular falha/retry somente em ambiente isolado ao alterar membros e atribuições; conferir consistência, ausência de perda silenciosa ou duplicação; registrar risco se operação não for atômica. |

### D. Modelos e recorrências

| ID | Prioridade | Ação e resultado esperado |
|---|---|---|
| D01 | P1 | Criar modelo de projeto/tarefa com subtarefas e campos disponíveis; instanciar em projeto fictício. |
| D02 | P0 | Usar modelo não autorizado de outra organização; rejeitar. |
| D03 | P1 | Criar recorrência de teste com frequência e data futuras; conferir próxima execução e cancelamento. |
| D04 | P0 | Executar geração recorrente em ambiente isolado duas vezes; não duplicar ocorrência que já foi criada. |
| D05 | P1 | Alterar/pausar regra autorizada; preservar instâncias já geradas. |

### E. Produção, qualidade, capacidade e relatórios

| ID | Prioridade | Ação e resultado esperado |
|---|---|---|
| E01 | P1 | Configurar parâmetros/campos disponíveis da produção em projeto fictício e iniciar execução. |
| E02 | P1 | Registrar produção com dados válidos; totais e histórico consistentes. |
| E03 | P0 | Informar quantidades inválidas ou transição proibida; rejeição controlada sem alterar histórico. |
| E04 | P0 | Conferente autorizado aprova lote/tarefa; operador sem concessão não aprova pelo cliente ou API. |
| E05 | P1 | Registrar rejeição e retrabalho; motivo, contadores, vínculo e retorno à execução preservados. |
| E06 | P1 | Conferir atualização do painel de capacidade e carga após mudar atribuições. |
| E07 | P1 | Conferir períodos 7/30/90 dias e filtro por projeto em relatórios, sobretudo fronteiras de datas. |
| E08 | P0 | Relatório de usuário autorizado não contém projeto de outra organização nem dado fora de seu escopo. |
| E09 | P0 | Exportar PDF: arquivo válido, resumo, filtro e escopo corretos, acentos legíveis, estados vazios tratados. |
| E10 | P0 | Exportar XLSX: arquivo válido, detalhes e cabeçalhos coerentes, números/acentos e nomes de abas legíveis. |
| E11 | P0 | Inserir como dado fictício texto iniciado por =, +, - ou @; exportação não deve executar fórmula maliciosa. |
| E12 | P1 | Abrir PDF e XLSX nos leitores usuais; conferir legibilidade e somas com amostra de dados autorizada. |
| E13 | P1 | Exportar período sem registros; relatório compreensível, sem erro 500. |
| E14 | P0 | Chamar exportação diretamente com usuário não autorizado ou ID cruzado; negar ou limitar ao escopo. |

### F. Notificações e integrações

| ID | Prioridade | Ação e resultado esperado |
|---|---|---|
| F01 | P1 | Gerar atribuição ou pendência de material fictícia; destinatário correto recebe notificação interna prevista. |
| F02 | P0 | Usuário B não lê/edita notificação de A; convite/comunicação usa destinatário autorizado. |
| F03 | P1 | Marcar como lida e conferir estado após atualizar; preservar conteúdo e histórico conforme política. |
| F04 | P1 | Conferir registro do Nexus no Connect, caso publicado; endpoints e estado reais sem exposição de tokens. |
| F05 | P0 | Verificar leitura Business somente no contrato autorizado e autenticado; nenhum pedido de escrita, faturamento, cobrança ou contrato. Sem autenticação, negar; com erro do provedor, falhar de forma controlada. |
| F06 | P0 | Conferir Analytics: piloto desabilitado por padrão enquanto não houver liberação; não enviar dados pessoais nem iniciar rastreamento externo por surpresa. |
| F07 | P1 | Quando uma integração estiver desligada/indisponível, Nexus permanece útil e apresenta status/mensagem objetiva sem fingir sucesso. |

**Nota v0.1.93:** F04–F07 são condicionados à implementação efetivamente publicada e contrato autorizado. Registro Connect, consulta Business restrita somente leitura e Analytics com piloto desabilitado são o escopo previsto, não afirmação de integração ativa. Atualizar o resultado com evidência real de publicação.

### G. Layout, acessibilidade e links

| ID | Prioridade | Ação e resultado esperado |
|---|---|---|
| G01 | P1 | Conferir página inicial/apresentação e botão Acessar módulo; apontam ao destino oficial. |
| G02 | P1 | Conferir menu lateral, cabeçalho, logotipo, rodapé, botão Voltar/portal e Sair segundo padrão visual AnnA One. |
| G03 | P1 | Usar desktop e celular (320–430 px): cards compactos, sem espaços excessivos, tabelas utilizáveis, nenhum controle cortado. |
| G04 | P1 | Navegar por teclado, conferir foco, contraste, rótulos acessíveis e mensagens sem depender só de cor. |
| G05 | P1 | Testar links profundos válidos/inválidos, páginas de erro, carregamento lento e ausência de dados. |
| G06 | P1 | Conferir que ambiente de produção não exibe selo indevido de desenvolvimento e que os estados reais não são mascarados. |

## 4. Auditoria técnica: execução e separação das evidências

Executar a partir de um checkout limpo do commit candidato. Não presumir sucesso: guardar os comandos, código de saída e resumo obtido.

- Inspecionar o manifesto e lockfile existentes; instalar com o comando de instalação reproduzível definido pelo projeto.
- Executar testes automatizados Nexus (por exemplo, `npm test` a partir do diretório `teamhub`, se confirmado no manifesto).
- Conferir sintaxe do servidor `node --check server.mjs` e dos scripts frontend conforme formato do projeto.
- Executar testes de autorização, isolamento entre organizações, rotas protegidas, fluxos de projetos, tarefas, subtarefas, relatórios e qualidade, incluindo negativos.
- Exercitar migrações e consultas com dados isolados (PGlite quando disponível), incluindo condições de falha e reexecução. Teste PGlite não equivale a teste da Neon.
- Validar formatos de exportação usando leitor de PDF e leitor XLSX, além dos testes de escopo e conteúdo. Não presumir validade a partir do código HTTP.
- Testar integrações com mocks/casos de erro, ausência de configuração, autorização e sucesso contratual. Mocks não provam integração live.
- Inspecionar diffs para garantir ausência de segredos, tokens, dados pessoais reais e alterações fora do módulo.
- Conferir documentação e links; rodar `git diff --check`.
- Registrar evidências específicas desta release com commit, teste e ambiente. Evidências de outra versão não devem ser apresentadas como execução da candidata atual.

## 5. Neon, dados e alterações de esquema

1. Inventariar esquema atual e migrações previstas pelo diff; não executar DDL experimental em produção.
2. Se a versão alterou dados/esquema, preparar teste isolado/branch de homologação dentro da disponibilidade gratuita, validar migrações repetíveis e compatibilidade com a versão anterior. Documentar estratégia de restauração e ponto de recuperação antes de qualquer alteração.
3. Não realizar exclusões em massa, truncamento, reset, mudanças de credenciais ou privilégios globais. Manter dados, vínculos, permissões e autoria.
4. Comparar contagens agregadas pertinentes sem expor registros privados; validar saúde, leitura e consistência após publicação.
5. Se a versão não tem migração, declarar explicitamente após inspeção do diff. Não criar infraestrutura desnecessária.

## 6. Publicação e validação pós-publicação

- Garantir que o GitHub contém exatamente o commit candidato aprovado nos testes, com changelog e versão coerentes.
- Usar a infraestrutura existente do módulo: verificar deploy real no provedor configurado; não contratar plano pago nem mudar DNS sem necessidade.
- Conferir domínio público Nexus e página/rotas do Portal. Registrar versão e saúde observadas no ambiente live, não inferidas de um push.
- Verificar recursos estáticos e interface; identificar commit/versão publicada.
- Verificar redirecionamento sem sessão e respostas não autenticadas apropriadas, sem forjar conta real. Health/status não equivale a login real.
- Confirmar logs sem novos erros relevantes e integração de banco conforme recursos acessíveis. Não declarar logs ou bancos verificados se indisponíveis.
- Em falha, suspender avanço; registrar causa, escopo e versão estável. Reverter código apenas se compatível com esquema e dados; preservar registros gerados. Caso contrário corrigir em nova versão compatível.
- Se Cloudflare, Render ou outro provedor exigir procedimento manual/credenciais, registrar publicação pendente, não dizer publicada. Se houver prova de deploy live da candidata, guardar referência.

## 7. Triagem de riscos de fechamento

| Risco | Tratamento |
|---|---|
| Permissões só no frontend | Confirmar testes negativos diretamente na API. |
| Atribuições/membros inconsistentes em escrita concorrente | Em ambiente isolado, simular falhas no intervalo entre atualizações dependentes; exigir consistência transacional ou registrar correção/resiliência pendente. |
| Organizações misturadas | Validar login multi-organização e todos os endpoints relevantes. |
| Relatório aparentemente vazio por filtro incorreto | Comparar com amostra autorizada, testar limite de datas e escopo. |
| E-mail não entregue | Verificar configuração, entrega real autorizada, resposta diagnóstica e fila se houver. |
| Integração apresentada como pronta sem atividade externa | Diferenciar contrato/registro, testes mock e comprovação live. |
| Banco ou provedor gratuito indisponível | Não criar plano pago automaticamente; registrar limite operacional. |
| UI compacta perde acessibilidade | Teste visual e teclado no desktop e celular. |

## 8. Registro de versões e aceite

Registro das evidências técnicas verificadas. A publicação da candidata v0.2.0 deve ser registrada junto à entrega final; a homologação real segue separada:

| Versão | Commit/link | Testes executados e resultado | Publicação verificada | Pendência |
|---|---|---|---|---|
| v0.1.91 | c824b28 | 53 Node; SQL isolado e Playwright | Render + Portal confirmados | Conta real e produção real |
| v0.1.92 (relatórios PDF/XLSX) | cc2c376 | 56 Node; SQL, OpenPyXL/PyMuPDF e downloads em 390/1440 px | Render confirmado e portal atualizado em main | Exportação com conta real |
| v0.1.93 (integrações) | 575408f (Nexus), cf0783a (main) | 56 Node Nexus; 73 Business + CI | Render, Connect v0.4.1 e Worker Business run 71 confirmados | Consulta real; Analytics piloto sem coleta |
| v0.2.0 (estabilização e documentação) | Ver histórico GitHub desta versão | Ver relatório técnico de fechamento | Ver registro de publicação nesta entrega | Homologação com contas e operação reais |

| Ambiente | ID de cenário | Papel e org. (rótulo fictício) | Data/hora | Resultado real | Evidência/observação |
|---|---|---|---|---|---|
| | | | | NÃO EXECUTADO | |

### Gate de aceitação

- [x] Testes indispensáveis da candidata: 56 Node e seis suítes SQL isoladas aprovadas. Verificar também regressão de interface no relatório de entrega.
- [ ] Versão e publicação confirmadas no domínio/serviço oficial.
- [ ] Dados e infraestrutura existentes preservados; migrações/contingência coerentes com o diff.
- [ ] P0 de segurança e integridade validados com contas reais autorizadas, incluindo isolamento multi-organização.
- [ ] Fluxos P1 aprovados ou pendências registradas e aceitas pelo responsável.
- [ ] Documentação corresponde à interface e à versão efetivamente publicada.
- [ ] Master/administrador confirma a operação segundo regras centrais.

Se os três primeiros itens estiverem concluídos, declarar **entrega técnica publicada**, separando a homologação operacional ainda pendente. Declarar **aceite operacional completo** unicamente depois da validação P0/P1 exigida com contas reais e registro do aceite. O usuário decide, com base nas pendências demonstradas, quando iniciar outro módulo.
