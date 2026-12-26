# Controle de publicação do Worker central AnnA One

**24/12/2026 — a versão 60c3d29e foi a base registrada; a última versão confirmada posteriormente é e048b9d7 (manifesto atual).** A versão efetivamente ativa deve ser reconferida no Cloudflare antes de cada publicação.
O workflow legado fazia checkout de uma revisão fixa anterior e podia reinstalar um Worker sem as últimas rotas compartilhadas. O workflow foi desativado administrativamente no GitHub (histórico mantido), e o arquivo no branch principal substituído por uma rotina que apenas recusa execução. Não há etapa de deploy, checkout de revisão antiga, secrets, conexão a banco ou operação no Cloudflare nessa rotina. Mesmo se for reativada em main, ela não publica. Não reexecutar execuções históricas. Nenhum outro workflow foi desativado.

A verificação read-only da versão atual no Cloudflare registrou o hash SHA-256, o tamanho em bytes UTF-8 e 17 marcadores de rotas anteriores, incluindo Agenda, Flow, Nexus, Connect, monitoramento, gestão central e Auditoria. O manifesto não contém código, dados ou credenciais. O código vivo permanece no histórico de versões do Worker, e o deploy não foi alterado.

## Liberações futuras — procedimento controlado
1. Obter aprovação de escopo, identificar o Worker correto e confirmar qual versão está ativa a 100% no painel Cloudflare. Nunca partir de um checkout histórico sem reconciliar todos os serviços.
2. Obter a fonte atual pelo editor autorizado, sem divulgá-la, armazenando-a apenas em área privada e temporária. O hash e tamanho devem corresponder ao manifesto. Não usar o código parcial no repositório como artefato de deploy. Uma fonte divergente representa outra versão e exige nova avaliação; não atualizar o manifesto só para passar o teste.
3. Para uma inserção isolada revisada, exportar o patch aprovado e registrar o SHA-256. A âncora deve aparecer uma única vez na fonte anterior. Gerar o candidato sem excluir nem reescrever outros trechos e executar o guard de integridade. Para mudanças que necessitem substituir linhas, revisar e testar o diff completo em etapa própria; a rotina atual deliberadamente não autoriza substituições.
4. Antes de qualquer publicação, executar as regressões específicas e transversais (autenticação Portal, autorização por organização, rotas essenciais, política Master e integrações). Validar sintaxe e execução em ambiente isolado; nenhuma credencial de produção deve entrar no teste. Uma passagem no guard prova preservação de bytes fora da inserção, não prova semântica nem segurança do novo código.
5. Imediatamente antes da publicação separada e autorizada, conferir novamente a versão ativa, não usar a rotina antiga, aplicar somente a alteração revisada e conferir o candidato no editor. Após publicar uma vez, confirmar o novo ID e 100% do tráfego no Cloudflare e executar testes do Portal. Se a interface apresentar erro, conferir o estado real antes de repetir; não restaurar uma versão histórica às cegas. Se um rollback for necessário, preservar a evidência e confirmar versão, escopo e compatibilidade dos módulos antes de executá-lo.
6. Registrar o novo manifesto e resultado dos testes somente após confirmação em produção. Nenhum segredo ou código privado deve entrar no Git.

## Guard local (sem conexão com a nuvem)
```sh
node --test security/central-worker-release/guard.test.mjs
node security/central-worker-release/guard.mjs snapshot security/central-worker-release/baseline.json VERSAO_ATIVA /caminho-privado/index.js
node security/central-worker-release/guard.mjs insertion security/central-worker-release/baseline.json VERSAO_ATIVA /caminho-privado/base.js /caminho-privado/candidato.js /caminho-privado/ancora.txt /caminho-privado/patch.txt SHA256_PATCH
```
O operador deve conferir a versão no painel; o guard não autentica no Cloudflare nem pode confirmar a versão por si só.
Os testes no GitHub usam apenas casos sintéticos, sem secrets ou dados de produção. O workflow de regressão e o coletor de auditoria continuam independentes.

## Reativação futura
A publicação central automatizada permanece bloqueada por projeto. Para criar um novo pipeline, primeiro consolidar em fonte revisada toda a aplicação compartilhada, dependências, bindings e configuração de deploy; comparar com a versão viva em ambiente controlado e demonstrar preservação das rotas e regressões dos módulos. Não confundir o manifesto/guard de integridade com um pacote reprodutível do Worker. Não restaure o workflow legado.

## Etapa 5 — substituições pequenas revisadas e conferência pública
O modo `replacement` confere uma a cinco substituições pequenas e não sobrepostas. O plano privado JSON identifica `schema_version: 1`, `base_version`, `base_sha256`, `candidate_sha256` e `replacements` (cada uma com `label`, `before`, `after`). O SHA-256 do plano deve ser conferido contra a revisão aprovada independentemente do candidato. Trechos devem existir exatamente uma vez na fonte original. O guard não autoriza substituição global, remoção de marcador, upload, alteração de configuração ou deploy. Não guardar o plano/fonte privada no Git.

```sh
node security/central-worker-release/guard.mjs replacement security/central-worker-release/baseline.json VERSAO_ATIVA BASE_PRIVADA CANDIDATO_PRIVADO PLANO_PRIVADO_JSON SHA256_PLANO
node security/central-worker-release/smoke.mjs
```
A conferência pública solicita somente GET sem credenciais: banco conectado e sete rotas protegidas retornando 401/403. Não imprime corpos protegidos, não comprova autorização por perfil, nem substitui homologação autenticada ou comparação de fonte e bindings. O pipeline central legado continua bloqueado.
