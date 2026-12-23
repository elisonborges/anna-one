# AnnA Connect v2.2 — Etapa 5: reconciliação e rastreabilidade
23/12/2026

## Fluxo de recuperação
1. Um comando nativo tem ID único e resultado original (confirmado, recusado, incerto ou pendente). O registro original nunca é reescrito pela conferência.
2. O Master escolhe a instituição e abre Governança → Comandos e reconciliação. Comando incerto ou recusado pode ser conferido; pendente só após três minutos, para evitar concorrência com o processo em execução.
3. A API verifica a sessão Master e a instituição do comando, consulta **somente por GET** a fonte nativa (ponte central para Classroom/Recepção, API nativa da Agenda). Não repete a alteração original.
4. Registra evidência com autor, hora, operação, estado observado e resultado: coincide com solicitação, diverge ou fonte indisponível. Estado atual coincidente não prova que o comando original foi executado.
5. Divergência ou fonte indisponível cria no máximo um evento técnico de aviso por comando, transacionalmente; conferências posteriores preservam esse vínculo e não geram duplicatas. O Master abre o evento pela página de governança e pode usar a rotina existente de ocorrências. Nenhum chamado, aviso, e-mail ou execução automática é criado.
6. Se houver necessidade de nova alteração, o Master volta ao controle de origem e confirma um novo comando depois de consultar o estado real. Revisões têm ID único; repetir o mesmo ID retorna a evidência anterior.

## Segurança e dados
Tabela aditiva connect_native_command_reviews, RLS habilitada; somente service_role tem SELECT/INSERT. Chave estrangeira composta impede associar comando à instituição incorreta. RPC SECURITY INVOKER com search_path fixo, execução negada a anon/authenticated. Comando original bloqueado durante registro e correlação, histórico somente append. Sem dados pessoais externos, sem exclusão e sem habilitação real. Limite de 20 comandos recentes e 200 conferências na listagem de governança, explicitado se atingido. A autorização nativa e a liberação por instituição continuam inalteradas.

## Teste reproduzível
Node 24, @electric-sql/pglite@0.6.4, playwright-core@1.66.1, @sparticuz/chromium@158.0.1. 
- `node --test connect/reconciliation-db.test.mjs connect/reconciliation-edge.test.mjs`: 11 testes novos.
- `node connect/reconciliation-browser.test.mjs` (raiz): 4 cenários.
- 29 regressões API/SQL de catálogo, segurança, governança e comandos nativos.
- Verificação de produção deve confirmar rotas protegidas, dados anteriores intactos e painel Master; não criar comandos reais ou ocorrências de teste no banco de produção.

A homologação integral das integrações com instituição e dispositivos reais permanece separada. Próxima etapa: consolidação operacional com testes ponta a ponta, revisão dos contratos restantes, apresentação e manual.
