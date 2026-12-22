# AnnA Flow v1.6.0 — Consolidação técnica e roteiro de homologação

Consolidação conforme Plano Diretor v2.0, sem alterar a operação de outras soluções do ecossistema. A versão técnica é publicável após testes e verificação do deploy; homologação institucional e física exige os passos abaixo, e não é presumida.

## Correções prioritárias
- Emissão ordinária idempotente: nonce UUID por solicitação, vínculo ao usuário ou equipamento, HMAC do conteúdo (sem nome/documento em claro), mesma numeração, jornada e QR quando houver repetição. O comprovante sem identificação é persistido sob o bloqueio da fila. Após perda de resposta, recuperar por nonce ou encerrar tentativa sem emitir; o encerramento cria uma marca que rejeita uma requisição atrasada. Nenhuma nova senha é criada para recuperar uma anterior.
- Ações de guichê com confirmação do código, horário e identificação da jornada; registros de falta com horário correspondente. Tela desatualizada não conclui, transfere ou registra falta de outra pessoa. A chamada continua sob o bloqueio da fila.
- Equipamentos de emissão e TV não podem ler a fila interna; terminal exige funcionário autenticado e unidade vinculada. Revogação não permite fallback silencioso para um terminal não vinculado. Painel público mantém projeção mínima autorizada.
- Login local com cliente ativo, tentativas limitadas por origem e credencial, verificação assíncrona de senha e resposta genérica. Revogação da sessão institucional no logout administrativo. Exceções inesperadas não derrubam o processo de atendimento. Cabeçalhos de segurança e prazos de recepção de requisições.
- Prioridade recusada no servidor para serviço sem prioridade habilitada, inclusive emissão comum; seleção no totem/recepção reflete a configuração.
- Padrão institucional aplicado às telas legadas de emissão, administração, acesso, dispositivo, login e mídia local, preservando telas operacionais escuras e impressão. Navegação, rodapé e foco visível; ajustes responsivos compactos.

## Evidências técnicas
1. `npm test`: 180 testes automatizados, incluindo regressões, autorização, fila, PDF/QR, tokens, limites, idempotência e segurança.
2. `tests/homologation-http.mjs`: 131 verificações HTTP reais do servidor com PostgreSQL embarcado, usando 66 tabelas do esquema real (snapshot **somente schema**, sem dados/segredos do Neon) e duas instituições fictícias. Inclui login, perfis Master/admin/atendente, isolamento entre instituições, totem/terminal/TV, QR, prioridade, recuperação, chamada/falta/retorno/transferência/conclusão, aceite entre órgãos, guichê físico compartilhado, fluxo obrigatório, agenda e capacidade, QR web, relatório por e-mail com provedor simulado, contingência, supervisão e credencial de integração. 20 requisições HTTP concorrentes com a mesma solicitação produziram uma única senha; conexão SQL embarcada serializada, não representa benchmark da infraestrutura Render/Neon.
3. `tests/homologation-db.sql`: executado apenas em branch isolada do Neon, verificando nonce, jornada, marca de abandono e constraints com rollback de todos os dados fictícios. A migração é aditiva; estado e histórico principal conferidos por contagem e hash.
4. `tests/homologation-browser.py`: Chromium, API simulada, recuperação após recarga, tamanhos de comprovante 58/80 mm/A4, e 11 telas verificadas em 390 px e 1440 px sem transbordamento horizontal. QR recuperado e renderizado no navegador; decodificação verificada pelos testes de regressão anteriores. Não substitui impressão física ou leitor de tela.
5. Restauração Neon: checkpoint da v1.5.29 em branch isolada com hashes e contagens coincidentes; não restaurar a produção sem autorização. Infraestrutura existente, sem serviço pago e sem credenciais/publicações em módulos externos.

### Reproduzir
```sh
npm ci
npm test
# Opcional, fora das dependências de produção; sem dados reais:
npm install --prefix /tmp/flow-pglite --no-save @electric-sql/pglite
PGLITE_MODULE=/tmp/flow-pglite/node_modules/@electric-sql/pglite/dist/index.js node tests/homologation-http.mjs
# Chromium e Python Playwright instalados no ambiente de testes:
CHROMIUM_PATH=/caminho/chromium python tests/homologation-browser.py
```
Executar SQL de homologação somente em branch isolada. Não provisionar usuários de teste na produção. Importar o DDL de teste somente em banco descartável: não contém registros, não é migração de produção.

## Roteiro de aceite operacional (restante)
- [ ] Acesso Portal/Master e administrador real, sem compartilhar senha; testar duas instituições autorizadas e revalidar logout e revogação.
- [ ] Vincular um totem, uma recepção, dois terminais de guichê e TV; testar chamadas e som em equipamento real.
- [ ] Imprimir comprovantes 58/80 mm e A4, ler QR em dois celulares, verificar contraste, legibilidade, teclado e leitor de tela.
- [ ] Desconectar internet do totem dedicado, preparar comprovante, reconectar e reconciliar; provocar perda de resposta de emissão e confirmar uma senha.
- [ ] Conferir e homologar autorização de prioridade, modalidades Particular/Convênio, fluxos, capacidade e políticas de identificação de uma instituição piloto.
- [ ] Validar carga/performance na infraestrutura gratuita em janela autorizada; testes locais não determinam capacidade real. Monitorar Render e Neon, sem workers pagos.
- [ ] Homologar integração real Pull v1 com Connect/Display/Analytics e vínculos/licença Business no Portal utilizando credenciais separadas, sem URL ou token em registros públicos. Recepção, Service Desk/Infra e Jurídico ainda dependem de contratos/validação entre módulos.
- [ ] Definir retenção, expurgo seguro, responsabilidade de dados entre órgãos e política de proteção de anexos com responsável institucional. Não há expurgo automático; recibos de idempotência têm registro mínimo e devem ser abrangidos pela política futura.
- [ ] Validar procedimento de recuperação integral, RPO/RTO institucional e aprovação de liberação operacional. Janela de recuperação gratuita finita, conferida na etapa anterior.

Resultado: consolidação técnica e publicação incremental; aceite físico, carga real, integrações externas efetivas e requisitos jurídicos ainda pendentes. Recursos opcionais continuam sujeitos aos controles Master/institucional da v1.5.30. Não mudar o modo de licenciamento, reduzir dados ou autorizar integrações automaticamente.
