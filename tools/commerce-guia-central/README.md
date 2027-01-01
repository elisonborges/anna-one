# Commerce–Guia: candidato de registro central e autorização Master
**Homologação isolada, sem implantação automática.** Complementa `tools/commerce-guia-link-lab` (prova offline sintética). Não se conecta ao PDV, não ativa o emissor de licenças, não altera a sincronização, não escreve em produção, não publica anúncios.

## Migração e autorização
`001-link-registry.sql` é uma migração aditiva candidata de PostgreSQL. Depende da migração existente `services/anna-gestao-comercial/issuer/db/001-installation-registry.sql`; a CI carrega ambas em uma instância PGlite descartável. Nenhuma alteração nas tabelas existentes. A migração não insere escopos, chaves ou consentimentos. O piloto precisa ser habilitado em linha exata e com janela de até 30 minutos pelo responsável da base; sua revisão muda quando a janela ou o estado mudam. Reabertura não restaura a verificação anterior.

- `anna_commerce_guia_master`: só EXECUTE do procedimento de operações Master.
- `anna_commerce_guia_consent`: só EXECUTE do procedimento de consentimento independente; não possui acesso aos procedimentos Master. A futura integração de identidade do proprietário e aprovação do anúncio precisa autenticar o responsável antes de chamar este procedimento. **Não conceder esta credencial ao Worker Master.**
- Nenhum acesso direto às tabelas ou funções internas, nenhuma concessão a PUBLIC. O dono da migração deve ser uma função administrativa distinta. Em produção, instalar somente em branch de validação e revisar propriedade, privilégios transitivos e credenciais antes de qualquer implantação.
- Restrições: organização/loja/instalação exatas e ativas, instalação sob a identidade Master verificada, última concessão vigente e revisão correspondente, consentimento específico do proprietário independente, anúncio/perfil/revisão, impressão digital confirmada, chave sem reuso, nonce único, validade e revisão da janela. O SQL serializa mutações na linha do piloto e bloqueia leitura da instalação/escopo enquanto confirma, conforme o bloqueio usado pelo emissor. O Worker valida criptografia antes da chamada; a credencial de banco é um limite de confiança do serviço, não deve chegar ao navegador. Os eventos são append-only para os papéis de aplicação; o administrador da base continua responsável pela custódia do histórico.

## Rotas privadas candidatas
`index.mjs` usa a mesma biblioteca Neon da gestão existente e `worker.mjs` segue o fluxo de autorização Portal: binding privado `MASTER_AUTH` chama `/v1/auth/verify`, `/v1/admin/authorize` e `/v1/admin/institutions` com o Bearer do Portal; exige identidade ativa, Master e organização raiz autorizada. Os escopos vêm da configuração e não do cliente. Sem cookies, credenciais em URL, origem arbitrária ou CORS público. `wrangler.example.toml` não é uma configuração de implantação: nenhuma rota, preview ou workers.dev, flag falsa, sem segredos. O adaptador só consulta o banco quando a flag estiver habilitada. Um futuro proxy privado no Portal deve encaminhar a requisição depois de sua própria autorização.

POST /v1/link/context, /enroll, /challenge, /proof, /status, /revoke (todas sob /v1/link). Corpos JSON planos, ordenados por chave, sem duplicidade; mutações exigem confirmação. A prova é JSON canônico limitado a 8 KiB. Desafio assinado por chave de autoridade, verificado novamente junto à prova Ed25519 assinada pela chave inscrita. Recibo assinado por outra chave. Não reutilizar chave do emissor ou de sync; chaves privadas ficam em segredo próprio do ambiente. O desafio inclui revisões de janela e consentimento, além das demais revisões. Prova divergente ou vencida é recusada, vínculo anterior revogado ao girar chave/consentimento.

Status é restrito ao Master nesta fase e retorna projeção mínima, sem estoque, vendas, dados de clientes, licença ou identificadores internos de loja/instalação. A indisponibilidade, revogação ou divergência resulta em resposta negativa. A futura ligação privada Guia deve revalidar seu próprio anúncio (não usar recibo em cache como selo); ainda não existe credencial de consulta Guia nem rota pública. Não há transação distribuída com o banco Guia.

## Validação
```
cd tools/commerce-guia-central
npm ci
node --test central.test.mjs
```
Os testes executam SQL PostgreSQL (PGlite), papéis reais separados, chamadas HTTP ao candidato e respostas contratuais simuladas do binding Portal. Testam fluxo positivo, negação anônima e não-Master, escopo, separação de consentimento, assinatura, replay, retirada entre verificação/commit, revisão da janela, nova concessão e fechamento. Os UUIDs e chaves são fictícios. A prova central é criada pelo simulador Node a partir dos bytes do desafio; o CLI da etapa anterior só aceita `lab-*` e não é um executável de produção. Não afirmar que houve teste em sessão Master real, servidor Neon, cliente Windows físico ou instalação autorizada.

## Próxima etapa
1. Homologar o contrato de consentimento no Guia com autenticação individual do proprietário e autorização vigente do anúncio; implementar acesso privado de leitura e revalidação entre serviços.
2. Aplicar as migrações em branch isolada com credenciais restritas, testar a ligação privada com sessões reais Portal/Master e proprietário em fixture dedicada. Deixar produção, publicações e operação comercial desativadas.
3. Desenvolver integração local real do PDV (licença vigente + chave separada protegida via ACL/DPAPI, sem exportação de credencial), UI Master simples, aceite físico x86/x64 e rede LAN. O CLI de laboratório não pode ser empregado em instalações reais.
