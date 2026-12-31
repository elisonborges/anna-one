# AnnA Commerce — v0.2.13 (GC-05, piloto técnico)
Base do Plano Diretor AO-GC-PD-001 v1.0, 29/12/2026. Módulo comercial operacional, não substitui AnnA Business. 
**Este pacote é um piloto exclusivamente fictício, sem liberação de lojas, emissão fiscal, pagamento real ou cobrança.** Não use informações de clientes.
 
## Pacote portátil para Windows

**Atualização desde v0.1.x:** encerre o piloto anterior (inclusive o terminal) antes de extrair e abrir a nova versão em outra pasta. Na abertura o banco v1 é copiado pela API de backup SQLite para arquivo único `.pre-v020-*.sqlite` e recebe somente tabelas e índices aditivos, com validação de integridade da cópia. A versão antiga rejeita o banco atualizado para evitar gravar em schema incompatível. Preserve a cópia; não substitua o banco ativo sem conferência autorizada.
O ZIP portátil contém Python oficial embutido, SQLite e aplicação. Extraia todo o pacote e abra `INICIAR-PDV.cmd`, sem instalar Python ou baixar dependências durante a execução. Escolha x64 ou x86 de acordo com seu Windows (sistemas antigos fora de suporte não homologados). O caminho do banco não muda. O empacotamento reproduzível fica em `packaging/build_windows.py`, com SHA-256 oficial verificado de Python 3.14.11. O workflow Windows verifica integridade, inicializador e testes no interpretador embutido. Não é ainda o instalador definitivo nem liberação comercial.

## Identidade visual da loja (v0.2.3)
Nome oficial aprovado: AnnA Commerce; frente de caixa AnnA Commerce PDV. Área Loja permite editar nome comercial (até 80 caracteres) e logomarca PNG/JPG/WebP; a imagem é redimensionada para PNG 96 × 96 no próprio dispositivo, sem upload externo. Nome e imagem são armazenados localmente e isolados por organização/loja, com fallback de inicial e sem alteração dos registros comerciais. A prévia usa somente sessionStorage. A configuração é uma função administrativa do piloto de operador único; a separação de permissões reais depende do provisionamento GC-01. Nenhuma migração de esquema foi necessária.

## Prévia online contínua (v0.2.33)
Link: https://annaone.com.br/app/gestao-comercial/ . A página aponta para o mesmo HTML, CSS e JS utilizados pelo AnnA Commerce PDV local; não há cópia manual de telas. O caminho online seleciona exclusivamente `web/preview-api.mjs`, um simulador em memória/sessionStorage da aba com dados fictícios, sem chamadas ao backend, Neon, Portal, serviços financeiros ou WhatsApp. A identificação visual e o botão Reiniciar demonstração distinguem esse ambiente; a primeira abertura oferece um caixa fictício aberto e dois itens de exemplo. O simulador não substitui os testes de SQLite, consistência, recuperação, periféricos ou homologação presencial do programa instalado. Não inserir dados reais. Não integrar o link ao Hub de produção nem liberar clientes. Manter a prévia atualizada com a mesma interface a cada entrega; disponibilizar instalador para Elison apenas no marco final, conforme solicitado. O usuário não precisa baixar um ZIP a cada alteração.

## Frente de caixa v0.2.1
A tela de venda foi reorganizada: itens e quantidades à esquerda, registro por código/nome e quantidade à direita, total destacado e recebimento separado. Atalhos F2 (código), F4 (quantidade), Enter (adicionar), F8 (receber), Esc (voltar do recebimento) não substituem confirmação explícita. Consulta de produtos sob demanda; no celular, a área de recebimento permanece compacta. Não houve nova migração para quem já usa v0.2.0.
 
## AnnA Commerce PDV localhost (código-fonte)
Python 3.11+ (biblioteca padrão), navegador existente e SQLite. Não requer Electron, Node, servidor cloud, Neon, login online nem Internet durante o uso. 
1. Extraia o ZIP em pasta local. Windows: execute `INICIAR-PILOTO.cmd` com Python 3.11+ confiável instalado. Linux/macOS: `python3 server.py`. A página abre no navegador do computador.
2. Se o navegador não abrir, use o link privado mostrado no terminal. Não envie esse link a terceiros.
3. Caixa → fundo de troco (zero ou valor) → Abrir caixa.
4. Venda → buscar pelo nome/código (F2), adicionar e alterar quantidade. Exemplo: Água 500 ml começa com saldo zero; a venda deve continuar e gera saldo negativo.
5. Selecione Receber/finalizar e informe recebimento manual. Dinheiro aceita valor entregue e calcula troco; Pix, débito e crédito são somente declaração simulada. Nenhuma cobrança externa.
6. Caixa → leitura parcial, suprimento/sangria com motivo, fechamento com contagem e diferença.
7. Produtos → cadastro sem NF obrigatória, custo/preço, edição versionada, ajuste de estoque com motivo.
8. Feche o terminal com Ctrl+C; reinicie o serviço. O banco está no arquivo `~/.anna-gc-piloto/pilot.sqlite` e não é apagado. Para teste independente: `python server.py --data outro-piloto.sqlite --port 8788`. Não coloque arquivo WAL ativo em pasta de rede nem copie apenas o .sqlite enquanto estiver aberto.

Por padrão a aplicação é local em 127.0.0.1, sem CORS, com token de configuração temporário no servidor e operadores individuais autenticados por PIN local. A operação LAN por certificado e pareamento é opcional e exige configuração explícita (ver seção de terminais). Uso apenas com dados fictícios enquanto a identidade Portal/Master e concessão assinar/revogar não estiverem concluídas e homologadas. Não exponha à Internet nem libere clientes externos.
 
## Recuperação independente do servidor (v0.2.33)
- Se o servidor original e o banco ativo não estiverem disponíveis, a ferramenta local `recovery_tool.py` (no pacote Windows, `RECUPERAR-DADOS.cmd`) descriptografa a cópia `.annabackup` com qualquer uma das duas chaves de recuperação. Não precisa internet, banco ativo ou serviço externo.
- Exige novo caminho .sqlite inexistente e pasta protegida; valida o formato AES-GCM v1 compatível com a interface, integridade SQLite, schema conhecido, FKs e escopo organização/loja. Não aceita arquivo de demonstração, adulteração, chave incorreta ou sobrescrita. Não imprime chaves ou conteúdo pessoal, apenas contagens e resultado.
- O novo arquivo fica marcado como recuperação pendente: tentativa de inicializar o PDV normalmente é bloqueada. Não promova servidor em paralelo ao original; autorização de retomada explícita e conferência de operações incertas são próxima etapa. Não modifica servidor/banco original e não faz recuperação de dados reais sem autorização. Usar utilitário no piloto somente com dados fictícios.

## Continuidade — reabertura offline e rascunho automático (v0.2.32)
- No PDV local em origem segura, o navegador pode preparar os recursos estáticos para recarregar a mesma aba durante falha de rede. Não armazena respostas de API, credenciais, cliente ou pagamento em CacheStorage; a prévia pública não instala esse cache.
- Só a mesma sessão anteriormente validada, com turno conhecido e cópia recente de catálogo, entra em modo rascunho após recarga offline; acesso administrativo, nova autenticação/sessão e confirmação financeira ficam bloqueados. Nova aba sem sessão precisa reconectar.
- Carrinho aberto é guardado automaticamente em caso de perda de conexão (exceto operação incerta ou orçamento vinculado), mantendo o identificador; reconectar arquiva o carrinho para revisão antes de concluir. Se não houver armazenamento disponível, preserve a aba aberta e resolva o espaço. Teste de rede interrompida, reload, bloqueio de sessão diferente e confirmação única. Rede LAN física/TLS em equipamentos reais pendente.

## Continuidade — catálogo offline (v0.2.31)
- Com conexão ao servidor local, o PDV prepara automaticamente uma cópia de até 20 mil produtos, escopo banco/operador/PDV, sem custos, clientes, segredos ou saldo de estoque. Atualização manual opcional, automática ao iniciar e periodicamente em uso. Cópia válida por 24 horas e limitada a 3,5 MB; catálogo acima do limite não cria cópia parcial.
- Se a LAN falhar com a tela aberta, busca por nome/código e leitura de etiqueta de peso configurada continuam usando a cópia, com preços sujeitos à revisão e saldo não confirmado. Pode guardar novos carrinhos em rascunho, não finalizar venda/pagamento. Após reconectar, os produtos/preços/lotes são revalidados e a chave idempotente impede duplicação.
- Carregamento da aplicação após fechar/reiniciar terminal desconectado ainda precisa de cache de recursos e validação física. Nenhuma comunicação externa ou transação real.

## Continuidade do caixa — rascunhos (v0.2.30)
- Carrinho pode ser guardado no navegador do operador/PDV sem venda, pagamento, baixa de estoque ou emissão. Até 20 no mesmo contexto. Sem dados de cliente, credencial ou segredo; prévia limitada à sessão fictícia. Não apagar dados do navegador, preservar o dispositivo.
- Falha de comunicação bloqueia novas confirmações, preservando operação de resultado incerto (recuperação idempotente anterior). Rascunho pendente não é venda, não deve ser tratado como recebimento. Reconectar, verificar identidade do banco/PDV/operador, revisar cadastro/preço e reconfirmar eventual lote físico; mesma chave de operação impede duplicação, inclusive perda de resposta e recarregamento.
- Em caso de LAN indisponível, o carrinho já aberto pode ser guardado; catálogo local completo para novas consultas e carregamento offline de página ainda são próximas etapas. Single PC e servidor LAN já operam sem internet. Não executa pagamento eletrônico, sincronização externa ou promoção automática de servidor de contingência.

## Devolução com lote confirmado (v0.2.29)
- Devolução parcial/integral pode identificar os lotes registrados na venda original. Quantidades acumuladas por lote impedem duplicação; confirmação física explícita e revalidação transacional. Se já houve devolução não atribuída, não se presume o lote restante; a devolução comum permanece disponível.
- Se a recomposição ao estoque for confirmada, somente os lotes efetivamente devolvidos retornam à projeção; item não revendável preserva o registro sem recompor. Lote vencido não é incluído no estoque rastreável disponível. Devolução sem lote confirmado exige nova conferência.
- Migração v15→v16 aditiva com FK para linha da venda e devolução, preserva estoque e pagamento já registrados. Piloto fictício, não certifica obrigação fiscal/sanitária nem emite nota.

## Venda com lotes fisicamente confirmados (v0.2.28)
- Produtos com conferência física por lote podem selecionar os códigos efetivamente vendidos no carrinho. FEFO (primeiro a vencer) é sugestão editável, não confirmação automática. Validades vencidas não são sugeridas nem aceitas para atribuição. Confirme lotes e quantidade total antes da venda; comprovante registra códigos.
- A projeção usa a última contagem reconciliada e compras/vendas posteriores identificáveis. Compra sem lote aumenta quantidade sem identificação; venda sem lote confirmado, retorno/ajuste sem rastreabilidade, inconsistência ou divergência tornam a projeção indisponível e exigem nova conferência. Venda comum continua permitida e estoque negativo não bloqueia.
- Migração SQLite v14→v15 aditiva com rastreabilidade vinculada à linha de venda, revalidação do estoque e baseline na transação, isolamento por loja. Próxima etapa: devolução com vínculo de lote efetivamente devolvido. Não constitui certificação sanitária/fiscal de farmácia.

## Conferência física por lote (v0.2.27)
- Selecionar produto no estoque, contar lotes existentes (até 100) e quantidade sem identificação. Conferência registra data, operador, motivo, validade opcional, total físico e diferença; administrador escolhe explicitamente se aplica o total ao estoque geral por movimento compensatório. Caso contrário nenhuma movimentação é criada.
- Histórico imutável, proteção contra movimento/conferência concorrente e cópia anterior à migração SQLite v13→v14. Última conferência pode reutilizar somente os códigos, nunca presumir quantidade. Novas movimentações ou alteração de cadastro marcam a conferência como desatualizada.
- A contagem física não representa saldo contínuo por lote. Próxima etapa: vincular saída/retorno a lote confirmado e sugerir FEFO quando houver conferência confiável, sem bloquear venda comum nem inventar rastreabilidade.

## Rastreabilidade de lotes e validade (v0.2.26)
- Cada linha de entrada pode identificar até 12 lotes com código, quantidade e validade opcional; a soma não pode exceder o recebido, e duplicatas da mesma linha são impedidas. Registros preservam vínculo com compra, fornecedor, documento opcional e produto. Não movimentam estoque duas vezes.
- Estoque > Lotes e validade (entradas): filtros por produto/código/lote, validade vencida, até 30 dias, mais de 30 dias, ou não informada. A tela apresenta **quantidade recebida**, não saldo de lote. Conferir existência física antes de qualquer descarte. Controle de saída por lote/FEFO e devolução com rastreabilidade ainda são próximos passos.
- Migração SQLite v12 → v13 aditiva, cópia consistente e escopo por loja; prévia fictícia e teste de duas etiquetas/lotes, vencidos e sem validade. Venda comum continua sem bloqueio por estoque negativo ou validade da entrada histórica.

## Estornos de saldo anterior (v0.2.25)
- Somente administrador pode registrar estorno parcial ou integral da parte de um recebimento alocada ao saldo anterior; outras alocações de uma compra fiada permanecem intactas. Confirma motivo, valor disponível e revisão, preservando recibo, auditoria e histórico.
- Correção de lançamento incorreto restrita ao turno original ainda aberto (não reescreve turno fechado). Alternativamente registra devolução já feita manualmente pela forma original no caixa atual; exige confirmação e saldo suficiente em dinheiro. Não efetua transações eletrônicas nem devolve dinheiro pelo sistema.
- A dívida reabre pelo valor corrigido. Leituras e relatórios registram separadamente recebimentos brutos e estornos, por forma e turno; o dinheiro esperado é conciliado. Não cria venda, devolução de mercadoria, nem altera estoque ou faturamento. Migração v11 → v12 com backup. Teste fictício do recebimento R$20, correção R$10, quitação e devolução posterior em outro turno.

## Saldo anterior do caderninho (v0.2.24)
- No Caderninho Digital, administrador seleciona o cliente e registra apenas o saldo líquido pendente conferido na data de corte, com vencimento e referência opcionais. Não cria venda nem altera estoque ou caixa; evita duplicação por cliente e comando idempotente.
- Recebimentos parciais ou totais abatem a dívida, aumentam o caixa conforme forma de recebimento e preservam o histórico. Correção administrativa exige motivo, saldo de origem e valor recebido atuais, não pode reduzir abaixo do recebido e não equivale a estorno. Operadores não podem importar/corrigir.
- Migração SQLite v10 → v11 com backup consistente; tabelas aditivas de saldos, alocações e ajustes, sem alterar FKs de vendas ou devoluções. Prévia fictícia e testes de aceite: R$70 → R$50 → R$0; sem venda nova. Nenhum dado real inserido.

## Etiquetas de balança (v0.2.23)
- Perfil opcional de peso por estabelecimento, desabilitado por padrão: prefixo 20–29, código de produto de 4/5/6 dígitos e unidade do campo de peso de 1/10/100 g. Configuração exclusiva do administrador e auditada; operador consulta sem poder alterar.
- No PDV, código exato cadastrado tem prioridade. Etiqueta EAN-13 com prefixo configurado exige checksum válido, PLU exato de produto por kg e peso dentro dos limites. Exibe peso e subtotal calculado pelo preço vigente do cadastro; não interpreta campo de preço, não adiciona automaticamente. Zero/negativo em estoque não bloqueia a venda.
- Teste de etiquetas fictícias e leitor emulando teclado; configuração depende do manual de cada balança. Não é certificação física de modelo, protocolo serial ou etiqueta monetária. Compatibilidade real deve ser testada antes de liberar cliente.

## Âncora de confiança do piloto (v0.2.22)
- O Master pode baixar a chave pública oficial após validação criptográfica do par Ed25519. A chave privada nunca sai do emissor, não é incluída no repositório nem na distribuição do PDV.
- O workflow manual de preparação exige aprovação explícita do Master, organização/loja sintéticas fixas, cadastro ativo, emissão desabilitada e recusa substituir chave existente. Os segredos são provisionados apenas no Worker dedicado; nenhuma emissão é habilitada por esse procedimento.
- Antes da aprovação e da validação do piloto mantenha a emissão bloqueada. Não há liberação comercial de terceiros, pagamentos ou emissão fiscal.

## Conexão do cadastro piloto (v0.2.21)
- Credencial restrita do projeto Neon AnnA Commerce autorizada pelo responsável, armazenada como secret criptografado no Worker (nenhum valor no repositório). Registro central habilitado exclusivamente para a loja sintética AnnA One, com emissão de concessões ainda desabilitada. O contexto Master faz consulta de leitura com escopo confirmado antes de apresentar controles do cadastro. Não há integração de pagamento ou emissão comercial.
- Nenhuma credencial é exibida no Portal ou na demonstração. Verificar saúde do Worker e executar registro/revogação de instalação fictícia pela sessão Master, sem conceder acesso de terceiros. A chave do emissor assinante e a homologação da autorização real continuam em etapa própria.

## Cadastro e auditoria central (v0.2.20)
- Projeto Neon dedicado AnnA Commerce, região São Paulo, plano gratuito verificado e separado do banco Portal/Business. Migração aditiva `issuer/db/001-installation-registry.sql` testada em PGlite e no branch isolado `homologacao-provisionamento`; schema aplicado à produção vazia sem registros reais. O Portal continua responsável pela identidade e papel Master.
- Escopo piloto também é fixado em tabela de autorização administrada apenas pelo proprietário do banco, independente do Worker. Cada instalação precisa ser cadastrada explicitamente por Master antes de receber uma concessão. Consulta e mudança de situação com revisão otimista, motivo de revogação/reativação, escopo da organização/loja e responsável. Registro de concessão só é retornado ao navegador após persistência de seu identificador, validade, chave pública identificada e hash SHA-256 (não o token ou chave privada). A revogação central bloqueia futuras emissões, não consegue cortar instantaneamente uma instalação desconectada.
- Funções SECURITY DEFINER com escopo explícito, papel de runtime somente EXECUTE; não pode consultar tabelas diretamente ou modificar auditoria. Nenhum cliente externo, cobrança ou emissão fiscal. O Worker publicado mantém cadastro e emissão desabilitados até configurar conexão de privilégio mínimo e chave do emissor em segredo e homologar o fluxo real interno.
- Página Master permite consultar/cadastrar e revogar/reativar instalações, sob contexto verificado. Controles ficam desabilitados quando o cadastro central não está habilitado.

## Renovação e suspensão local (v0.2.19)
- Loja → Autorização do PDV aceita arquivo assinado mais recente com o mesmo responsável/escopo e valida a âncora já configurada. A concessão e identificador de versão são registrados juntos em SQLite; não exige reiniciar o servidor, não grava credenciais no navegador e nunca modifica vendas/turnos. Uma concessão inválida, antiga ou de outra loja não substitui a vigente.
- A suspensão explícita do administrador local bloqueia novas operações imediatamente e permanece depois de reiniciar. Consulta, replay confirmado, fechamento e backup continuam. Reativar exige concessão assinada mais recente, não a mesma que foi suspensa. Ainda é piloto exclusivo, e a revogação remota de uma instalação sem internet só pode ser efetiva pela expiração ou quando sincronizar.
- Após a primeira ativação, é possível iniciar o modo gerenciado sem `--grant` (a última concessão assinada é lida do próprio banco, sempre verificada com a âncora). O arquivo inicial continua necessário para uma instalação nova.

## Implantação pelo Portal (v0.2.18)
- Página exclusiva do Master em https://annaone.com.br/app/gestao-comercial/implantacao/ . Reutiliza sessão central, validação da identidade e contexto de organização/loja. Aceita arquivo de identificação gerado localmente (ou código da instalação); exige confirmação do piloto, permite validade 7/15/30 dias quando emissão habilitada. Não armazena autorização no navegador e limpa resultado ao invalidar sessão. O emissor isolado usa serviço de autorização central por binding, com emissão desabilitada em configuração publicada.
- Prepare banco novo com `--prepare-installation --request-file caminho.json` ou recupere a identificação de uma base existente usando `--installation-info --organization UUID --store UUID --data banco.sqlite --request-file novo.json`. Nunca sobrescreve arquivo existente. No PDV gerenciado, Loja → Autorização do PDV informa vigência e permite baixar identificação para renovação. O código/arquivo não é a concessão.
- O único escopo configurado é a organização AnnA One, loja sintética de validação identificada em issuer/wrangler.toml; nenhuma loja de terceiros é incluída. A emissão permanece bloqueada até preparar e verificar âncora oficial e chave privada em segredo, e validar o piloto real. Não há abertura de caixa comercial, cobrança nem emissão fiscal.

## Concessão assinada para instalação piloto (v0.2.17)
- O emissor isolado em `issuer/worker.mjs` consulta identidade e autorização Master no Portal, exige organização/loja piloto explicitamente configuradas e emite concessão Ed25519 com validade máxima de 30 dias, vinculada à instalação UUID, organização e loja. Desabilitado por padrão; nenhuma chave real ou liberação de organização é efetuada. O perfil administrador institucional permanece não habilitado.
- Para homologação técnica, use um arquivo novo e identificadores fictícios: `python server.py --prepare-installation --organization UUID --store UUID --data caminho-novo.sqlite`. O comando inicializa uma base vazia identificada (não é o banco padrão do piloto). Com concessão de teste e âncora pública confiável, `python server.py --managed-pilot --organization UUID --store UUID --data caminho-novo.sqlite --grant concessao.txt --issuer-key chave-publica.json`. O arquivo da âncora contém apenas {kid,publicKey} (Ed25519 pública de 32 bytes em base64url). Nenhuma chave privada deve estar na instalação local.
- O servidor verifica assinatura, finalidade, responsável Master, validade e escopo, registra a concessão mais recente e mantém piso de relógio; concessão expirada/relógio incompatível permite consulta, confirmação idempotente de lançamento já gravado, fechamento e cópia; bloqueia novos lançamentos. A mesma credencial deve ser renovada com emissão mais recente; não permite substituir responsável sem procedimento autorizado. A revogação instantânea não é possível sem comunicação; o prazo offline limita a exposição. Não há proteção contra administrador do sistema operacional que adultere arquivos/relógio. Não se trata de licença comercial definitiva; confiança da distribuição, emissão/revogação efetiva, sincronização, validação Portal/Neon, administrador e homologação ainda pendentes. Sem dados reais.
- A versão de demonstração pública continua independente de concessão. O modo padrão não semeia nem abre banco marcado como gerenciado. PyCryptodome 3.24.1 com hash fixado é incluída no pacote portátil x64/x86; no código fonte Linux executar `python -m pip install --require-hashes --only-binary=:all: -r requirements-pilot.txt`. A aplicação instalada não depende de Internet para validar a concessão.

## Leituras de caixa e histórico (v0.2.16)
- Impressão de abertura com fundo inicial, leitura parcial do turno aberto e fechamento com contagem/diferença. Histórico por data de abertura, operador e PDV (filtros administrativos), sem reabrir ou modificar turnos. Operador consulta apenas seus turnos no PDV atual; administrador consulta a loja. Documento gerencial não fiscal, sem homologação de impressora.

## Comprovantes e segunda via (v0.2.15)
- Consulta por código curto de 8 caracteres (se ambíguo, código completo) e 2ª via sem repetir a venda. Operador consulta apenas vendas próprias do PDV; administrador pode consultar sua loja. Não retorna custos nem dados pessoais. Formatos 58/80 mm e A4 no diálogo de impressão do navegador; selecionar papel compatível no driver. Não fiscal, sem emissão, e não comprova liquidação. Impressoras físicas ainda não homologadas.

## Divisão de pagamento (v0.2.14)
- Receber → Dividir pagamento: distribua o total entre dinheiro, Pix, débito, crédito e fiado. A soma deve ser exata, com pelo menos duas formas; troco apenas sobre a parcela em dinheiro. Fiado exige cliente cadastrado e vencimento. Comprovante discrimina cada meio. O registro é manual e não realiza cobrança. Sem alteração do esquema nem dos registros anteriores.

## Terminais pareados e rede local (v0.2.13)
- Em Loja → Terminais, cadastre código/nome e gere chave aleatória independente, mostrada uma vez. No acesso do operador, selecione PDV pelo código e chave de pareamento. Sessões vinculadas a operador e terminal; turnos separados, estoque/contas/base SQLite compartilhados pelo servidor. Rotação/ativação exige turno encerrado e revoga sessões. Operador não pode trocar PDV enquanto houver turno seu aberto em outro. Nenhuma pasta de banco compartilhada na rede.
- Modo padrão permanece localhost, sem exposição. A opção LAN do piloto exige endereço IPv4 RFC1918 específico, sub-rede /16 a /30, certificado TLS confiável com SAN IP correto e chave, e pareamento obrigatório. Exemplo de configuração local (substitua endereços e caminhos pelos reais): `python server.py --lan-address 192.168.1.20 --lan-network 192.168.1.0/24 --tls-cert loja-cert.pem --tls-key loja-key.pem`. Não use curinga, endereço público, encaminhamento de porta, proxy externo ou ignore alertas de certificado. Link administrativo inicial somente no próprio servidor; estações da loja usam o mesmo endereço HTTPS e credencial de operador.
- Testes de múltiplos PDVs usam loopback/dados fictícios e verificam estoque compartilhado, relatórios por operador/terminal, sessão/turno e TLS controlado. Nem rede de cliente, navegador físico, certificados, firewall ou credencial do Portal foram provisionados; instalação e homologação física ainda necessárias. Prévia online simula terminais sem rede real.
- Migração v9→v10 com backup `.pre-v0213-*.sqlite`; cópias v8/v9 antigas continuam válidas para recuperação separada/migração. Sem custos ou alterações no banco de módulos externos.

## Operadores e permissões locais de piloto (v0.2.12)
- Administrador fictício entra pelo link privado gerado no terminal. Loja → Operadores permite criar código e PIN de 6–12 dígitos para cada caixa, desativar/reativar ou redefinir PIN (revogação das sessões anteriores; turno aberto precisa ser encerrado pelo operador). PIN local derivado com scrypt e salt individual, sem registro de PIN em comandos/auditoria; sessões aleatórias em memória, expiração e limite de tentativas. O servidor continua somente localhost.
- Operadores têm Venda, Caixa, Fiado e Orçamentos; o servidor nega cadastro/preço/estoque/compra, cancelamento de orçamento/devoluções, relatórios gerenciais, backup e configuração. Catálogo para operador não inclui custo. A venda/turno é atribuída ao operador autenticado; outro operador não pode assumir o caixa aberto. Operação incerta só pode ser recuperada pelo mesmo operador. Cadastros e PINs nesta fase são **exclusivamente fictícios**; autenticação simulada na prévia (sem dados reais).
- Migração v8→v9 aditiva com backup `.pre-v0212-*.sqlite`. Cópias protegidas v8 continuam recuperáveis em banco separado com migração na abertura. Provisionamento assinado pelo Portal/Master, perfis reais e política de PIN/credencial ainda precisam de implantação e homologação antes de liberar terceiros; não há login produtivo paralelo nem acesso por rede nesta fase.

## Cópias protegidas e recuperação separada (v0.2.11)
- Em Loja → Segurança e recuperação, gere o arquivo .annabackup, que contém snapshot consistente SQLite (inclui WAL confirmado), conferência de estrutura/integridade/relações, criptografia AES-GCM-256 nativa do navegador e duas chaves aleatórias independentes para recuperar a chave de dados. As chaves são exibidas uma vez, não armazenadas no arquivo ou na aplicação; guarde em locais distintos. Perder as duas impede recuperar. Não compartilhe banco/chaves. Limite de 64 MB no piloto; bases maiores exigirão procedimento assistido.
- Recuperação exige arquivo e uma chave; valida autenticação criptográfica, formato, schema exato, loja, versão, integridade e chaves estrangeiras. Cria arquivo único em `recovery/AnnA-recovery-*.sqlite`, sem sobrescrever o banco ativo, nem apagar registros. Encerre o servidor antes de usar o banco recuperado com `--data`; confira e mantenha o original. Não executa recuperação em produção automaticamente. Cópias de migrações anteriores continuam locais, não compartilháveis.
- Prévia online usa conteúdo fictício isolado e permite demonstrar criptografia e conferência; nunca gera SQLite real nem substitui a sessão. Não há upload remoto, credenciais, dados reais ou custos. Configuração administrativa piloto; papéis locais na v0.2.12, cópia física/recuperação institucional pendentes.

## Reembolso de fiado recebido (v0.2.10)
- Para devolver uma venda fiada, o saldo em aberto tem prioridade sobre o reembolso de recebimentos já registrados. Valores pagos anteriormente podem ser reembolsados pelos meios em que foram recebidos, com limites por alocação de recibo e venda. Em venda mista, pagamentos imediatos e recebimentos de fiado são reconciliados separadamente; o sistema não duplica o estorno. Mudanças de recebimentos durante a devolução exigem nova consulta.
- O reembolso mantém venda, dívida original e recibos; registra a quantia devolvida vinculada ao recibo, atualiza caixa/relatório e extrato particular. Saldo em aberto não é reativado por reembolso de uma compra devolvida. Sem estorno eletrônico, Pix ou cartão real. Nova migração v7→v8 aditiva com backup `.pre-v0210-*.sqlite`.

## Caderninho Digital / fiado (v0.2.9)
- Cadastre cliente por nome e telefone opcional, com código de referência. Localize pelo nome, código ou telefone e filtre contas pendentes. Na venda, escolha Fiado, cliente e vencimento. A venda baixa o estoque e cria conta a receber, sem entrada financeira imediata. Não é operação de crédito bancário nem cobrança automática.
- Recebimento parcial ou total no caixa aberto, em dinheiro/Pix/cartão informado manualmente. Alocação às compras mais antigas (FIFO) com controle de saldo, idempotência e transação; saldo zero sai de pendências, mas compras, quitações e recibos permanecem. Recebimentos não duplicam faturamento e dinheiro recebido é somado ao caixa do turno atual. Extrato particular imprimível para o cliente, nunca público. Consulta remota autenticada/links privados dependem de integração e sincronização futura.
- Devolução de venda a prazo abate saldo em aberto no meio Fiado; a v0.2.10 acrescenta reembolso manual dos montantes quitados conforme as alocações dos recebimentos. Demais meios originais permanecem sujeitos aos limites.
- Migração v6→v7 com backup consistente `.pre-v029-*.sqlite`, tabelas aditivas de contatos, contas, recebimentos e alocações. Nenhuma cobrança, Pix efetivo, envio de mensagens ou liberação de clientes reais. Acesso ainda piloto de operador único.

## Orçamentos (v0.2.8)
- Área Orçamentos, sem caixa aberto: itens, quantidades inclusive peso, nome opcional e validade de 1 a 30 dias, preço congelado por revisão, código, consulta e impressão gerencial. Não reserva estoque, não cobra, não altera venda ou saldo.
- Conversão: selecione orçamento vigente com cadastro inalterado e caixa aberto. Carrega itens vinculados, protegidos de edição até desvincular; só o recebimento confirmado registra a venda e encerra o orçamento em uma transação. Expiração, mudança de preços/cadastro, alteração de itens, cancelamento e dupla conversão são bloqueados. Cancelamento exige motivo, preserva o registro. Sem emissão fiscal.
- Migração v5→v6 com backup verificado `.pre-v028-*.sqlite`, tabelas aditivas de orçamento/itens/encerramentos e idempotência. Prévia browser-only; nenhum dado real. Formalização de fornecedores e inventário em lotes continuam previstos.

## Importação de XML de compras (v0.2.7)
- Abra Compras → Importar XML. Leia localmente XML de NF-e/NFeProc até 2 MB e 99 itens. Declarações DTD/entidades e XML malformado são rejeitados; chave de 44 dígitos e protocolo, quando presente, devem ser coerentes. Nenhum XML é enviado a API, salvo em arquivo de auditoria ou consultado na SEFAZ. Não comprova autorização do documento.
- Fornecedor, chave e itens são exibidos; para cada linha, busque código de barras/código do XML e confirme vínculo com produto cadastrado. UN/KG/G têm sugestões de quantidade e custo; outras unidades ou divergências exigem conversão explícita. Diferenças de arredondamento/preço são exibidas. Não vincula códigos automaticamente e não cria produtos silenciosamente. Se um produto aparecer mais de uma vez, agrupe manualmente antes de lançar.
- Incluir XML apenas monta o rascunho, sem gravar estoque e sem alterar custo de cadastro automaticamente. A confirmação normal da entrada é indispensável. Chave de 44 dígitos tem unicidade por loja independentemente do nome do fornecedor, inclusive registros antigos consultados por referência exata. NF sem XML continua opcional. Sem migração de banco.

## Devoluções e estornos gerenciais (v0.2.6)
- Localize pelo período e código do comprovante, selecione a venda e devolva tudo ou parte das quantidades ainda disponíveis, inclusive em kg. Motivo obrigatório; opção por item de recompor o estoque ou registrar produto não revendável, sem apagar a venda. Preço e custo históricos; cálculo por diferenças cumulativas de arredondamento para não devolver centavo em duplicidade. Validação de versão, quantidade e meios originais evita corrida/duplicidade.
- Estorno é registro manual, não executa transferência, Pix, cartão ou operação fiscal. O caixa atual deve estar aberto; dinheiro devolvido reduz seu saldo esperado, com bloqueio se insuficiente. Turno original permanece intacto. Relatórios separam vendas brutas, devoluções na data efetiva, valores líquidos, custo/gerencial revertido apenas se voltar ao estoque e operadores/PDVs. Histórico de estoque tem filtro Devolução; CSV e registros auditáveis.
- Banco v4→v5: cópia prévia consistente `.pre-v026-*.sqlite`, tabelas aditivas de devoluções/itens/pagamentos, comando e outbox local idempotentes. Não há exclusão, reabertura de venda ou emissão fiscal. Perfis locais já disponíveis; autorização produtiva e provisionamento Portal/Master dependem de GC-01 antes de uso real. Prévia continua fictícia.
- LAN e backup local foram adicionados posteriormente; demais integrações e testes físicos continuam conforme Plano Diretor.

## Produtos vendidos por peso e balanças (v0.2.5)
- No cadastro, selecione unidade ou peso (kg). Preço de venda e custo são por unidade de medida indicada. Os produtos antigos preservam unidade original (un); unidade de produto com qualquer movimentação ou conferência torna-se imutável para não reinterpretar o estoque/vendas anteriores. Para mudar nesses casos, cadastre código novo.
- Ao escanear/selecionar produto por peso, informe o peso líquido explicitamente em kg (até três casas decimais) ou gramas inteiras. Nunca assume 1 kg. A quantidade interna em milésimos de kg equivale a gramas; subtotal em centavos é arredondado por linha. Estoque, entrada de compra, recibo, histórico e relatório exibem a unidade. Total de carrinho separa unidades e kg; ranking de vendas por faturamento, não mistura kg com unidades.
- Entrada manual e dispositivos que enviam peso numérico como teclado (modo HID/keyboard wedge) podem preencher o campo de peso. Enter vindo do dispositivo não fecha venda nem confirma peso automaticamente. O operador confere o peso líquido e confirma. **Ainda não há captura por USB serial/RS-232, rede, protocolos proprietários, identificação de estabilidade/tara, ou leitura de etiquetas de balanças; validar modelos e protocolos reais em GC-06.** Não substituir balança homologada, sua própria indicação de peso ou validação fiscal.
- A prévia oferece Banana a granel no estado fictício inicial; pode criar outros produtos. Banco local v3→v4 usa backup consistente `.pre-v025-*.sqlite`, marca v4 e metadados de unidade aditivos; nenhuma venda/unidade histórica reescrita e versões antigas rejeitam o schema atualizado. Migração direta de v1/v2 mantém os mesmos padrões de backup anteriores.

## Conferência e histórico de estoque (v0.2.4)
- Área Estoque: pesquise pelo nome ou código e confira o saldo, registre quantidade física e motivo obrigatório. O servidor verifica a versão do histórico de movimentações e do cadastro; se houver mudança durante a contagem, exige nova consulta e conferência. Qualquer diferença gera movimento compensatório, nunca apaga o movimento original. Contagem exata conserva a evidência sem adicionar movimento zero.
- Histórico filtrável por produto, tipo e período de até 31 dias; 200 registros por consulta, aviso explícito se houver mais resultados, CSV gerencial apenas para consulta não truncada. Vendas, entradas, ajustes e contagens mostram data de Brasília, motivo, referência e operador/PDV quando registrado. Estoque negativo permanece válido, inclusive após venda.
- Migração SQLite v2 para v3 aditiva, com cópia consistente `.pre-v024-*.sqlite` verificada antes da mudança. Para v1 direto à v3 mantém-se o backup `.pre-v020-*.sqlite`. Encerre o piloto anterior antes de atualizar; versões antigas rejeitam schema novo. Contagens e movimentos são transacionais e idempotentes. A prévia conserva os saldos da aba antiga e indica que seu histórico detalhado começa nesta atualização.
- Conferência por produto disponível no piloto, sem login produtivo. XML e devoluções foram adicionados posteriormente; inventário em lotes/campanhas continua pendente.

## Gestão de compras, formação de preços e relatórios (GC-03 inicial)
- Compras: fornecedor, nota fiscal de compra opcional como referência (não emissão nem validação fiscal), itens, quantidade decimal, custo unitário; confirmar gera entradas atômicas no estoque e histórico de compras. Documento repetido pelo mesmo fornecedor é bloqueado. Atualizar custo cadastrado é opcional, nunca altera o preço de venda. NF sem vínculo no cadastro de produtos continua permitida.
- Produtos: preço direto em R$, acréscimo (markup) ou margem sobre venda. O servidor calcula e valida o preço; custo e preço históricos das vendas anteriores não mudam.
- Relatórios: até 31 dias (horário de Brasília), filtro por PDV e operador, vendas, meios registrados manualmente, custo histórico, margem bruta, ranking até 100 produtos, saldo negativo atual, CSV gerencial com proteção de células de texto. A lista de compras tem até 200 entradas por consulta; busca por período. Os totais de venda não são liquidação financeira real.
- Ainda não há inventário em lotes; não confundir referência da NF com emissão fiscal. Não há sincronização ou autenticação produtiva.

## Limites técnicos e auditoria (GC-00)
- Portal/Master mantém identidade, concessões e escopo de organização; não criamos login paralelo produtivo. Loja local mantém sua atividade. Nenhuma migration ou concessão em Neon/Portal foi aplicada.
- Business: `app/business/db/011-catalog.sql` e 012 (catálogo e preços centrais), 021/024 (liquidação/fluxo), 041–043 (estoque central), 032–034 e 097 (fiscal), 079 (concessão), 084/086/087/088 (comandos idempotentes). Gestão não replica razão contábil/licenças; diário local e outbox ainda sem transporte, para integração futura explicitamente autorizada.
- Connect: `connect/registry.json`, catálogo 0.7.2, é a fonte do mapa de integrações. Outbox local grava eventos versionados mas sempre `local_only`; não envia, nem registra contratos/integrações ativas.
- Beauty Pro: `services/anna-barber/src/readiness.mjs` exporta `anna.commercial.attendance-draft.v1`, com escopo, chave idempotente, serviços, totais, estado draft_only e sem pagamento/fiscal. O piloto implementa apenas validador puro de prévia de comanda (sem gravação, importação real ou baixa); mapeamento autenticado UUID organização/unidade para loja será necessário.
- SQLite: transação BEGIN IMMEDIATE, WAL e synchronous FULL, foreign keys e escopo composto loja/organização. Venda, itens congelados, pagamento, estoque, comando idempotente, outbox e auditoria são uma única transação. Quantidades em milésimos; dinheiro em centavos inteiros, arredondado por linha. Não zerar saldo negativo. Repetição do mesmo código devolve a mesma resposta; colisão com outro conteúdo é rejeitada. A interface mantém o comando incerto para recuperação manual (não gera nova venda); o identificador do banco impede reenvio a outro banco. Perda total do armazenamento do navegador exige conferência antes de reiniciar operação.
- Cadastro e movimento de estoque sem NF são previstos para o piloto. Múltiplos pagamentos e troco estão disponíveis no domínio e na tela de recebimento. Não há TEF, Pix real, impressão fiscal ou sincronização ativa. O comprovante é gerencial, impressão pelo navegador, não homologação física.
- Não há exclusão de venda/estoque nem alteração retroativa de preços de venda. Inventário em lotes é próxima etapa, não procedimentos improvisados.

## Testes
`python -m unittest discover -s tests -v`. Testes browser: `npm ci` (dependência de desenvolvimento apenas), `npx playwright-core install chromium`, `npm run test:browser`. CI automatiza. Benchmark opcional: `python tests/benchmark.py` (20 mil produtos, mil vendas e fechamento; medida sintética, não certifica PC fraco). Os testes usam apenas banco temporário e localhost. Nenhuma chave/conta externa.
 
## Próximas entregas e critérios de conclusão
- GC-01: perfis/PIN local, terminal e backup implementados; emissor piloto e validação assinada local implementados; faltam implantação/âncora oficial, concessão/revogação efetiva e mapeamento org/loja autenticado, sem liberar terceiros.
- GC-02/03: operação local, abertura, leitura parcial, fechamento e histórico, vendas, compras/XML, estoque, devoluções, orçamentos e relatórios implementados; inventário por lotes e homologação com PC fraco ainda pendentes.
- GC-04: dívida, liquidação e reembolso de fiado concluídos localmente; consulta privada remota do titular depende de identidade/sincronização segura.
- GC-05: LAN TLS/pareamento e recuperação criptografada em banco separado preparados/testados; falta protocolo de sincronização autenticado, contingência para indisponibilidade do servidor local e rede física.
- GC-06: formatos gerenciais, reimpressão e peso manual/teclado preparados; adaptadores de balança e impressoras dependem de protocolos/modelos e testes físicos; preparar instalador final x86/x64 sem dependência de Python separado.
- GC-07: recebimento manual combinado implementado; adaptadores de pagamento e confirmação/reconciliação sandbox pendentes. Não efetuar cobranças reais.
- GC-08: referências e importação XML de compra não constituem emissão. Preparação fiscal e homologação profissional/SEFAZ pendentes.
- GC-09: extensões por segmento e compartilhamento com Beauty/Auto/Food preservando núcleo; falta concluir mapeamentos e pilotos.
- GC-10: jornada de aceitação completa, manual/fluxograma, instalador final, homologação física/institucional. Não considerar o módulo comercialmente liberado apenas por testes automatizados.


### v0.2.34 — Conferência da recuperação e retomada de demonstração

Use `RECUPERAR-DADOS.cmd --review "copia-selada.sqlite"` para consultar integridade, data do backup, última venda, contagem de registros e caixas abertos. Não liga o servidor nem divulga clientes. Para uma instalação gerenciada, informe também organização e loja.
Somente para demonstração, com todos os caixas fechados e após verificar fisicamente que o servidor original está isolado e que as operações/pagamentos pendentes foram conciliados, use `RECUPERAR-DADOS.cmd --prepare-demo "copia-selada.sqlite"`. A ferramenta solicita duas confirmações explícitas, cria outro arquivo, troca a identidade da instalação e registra a origem. Não sobrescreve nem inicia servidor. Cópia selada e original permanecem intactos. Instalações gerenciadas e caixas abertos ficam bloqueados para revisão especializada. O procedimento não desliga nem bloqueia remotamente o servidor original, e a data da última venda não prova ausência de transações posteriores.


### v0.2.35 — Conferência de caixas abertos em recuperação

`RECUPERAR-DADOS.cmd --review "copia-selada.sqlite"` também exibe cada caixa aberto, valor de abertura, recebimentos por forma, sangrias, suprimentos, devoluções e saldo esperado. Dados locais; não envia nada à nuvem.
Somente em demonstração, `RECUPERAR-DADOS.cmd --reconcile-demo "copia-selada.sqlite"` solicita o isolamento do servidor anterior, confirmação de conferência dos comprovantes e operações posteriores ao backup, dinheiro realmente contado e observação por caixa. Cria outra cópia **ainda selada**, com diferenças de caixa e fechamento auditado, preservando o original, vendas e estoque. Nenhuma diferença é corrigida artificialmente. A retomada da demonstração continua sendo uma etapa separada; instalações gerenciadas permanecem bloqueadas.


### v0.2.36 — Conferir uma operação interrompida

Se a comunicação falhar durante uma operação, o botão **Salvar código para conferência** gera um JSON contendo apenas identificador do banco, operação, operador e caixa; não contém cliente, produtos, valores ou formas de pagamento. Guarde em pasta protegida. Na cópia selada, use `RECUPERAR-DADOS.cmd --review "copia-selada.sqlite" --operation-evidence "anna-operacao-xxxxxxxx.json"`. O resultado distingue operação registrada, não localizada e identificação divergente, sem reexecutá-la, alterar dados ou confirmar liquidação. A ausência em backup não autoriza reenviar; operações posteriores e comprovantes externos devem ser conferidos.


### v0.2.37 — Extrato particular protegido do Caderninho Digital

Administração do piloto: selecione o cliente, toque em **Extrato protegido** e confira a confirmação. O sistema consulta o saldo atual, gera um arquivo cifrado AES-GCM com chave aleatória e exibe código separado apenas nessa sessão. A entrega do arquivo e código por canais distintos deve ser exclusivamente ao titular. O visualizador gratuito abre localmente, sem enviar dados à rede. O extrato contém loja, cliente, saldo, datas e parcelas em aberto; não inclui telefone, código interno, produtos, operador ou forma de pagamento.
É uma fotografia do saldo na emissão, não uma página de consulta em tempo real, não pode ser revogada após entrega e deve ser substituída por extrato novo após a quitação. Não houve envio a clientes reais ou habilitação de dados na nuvem. A consulta dinâmica continua dependente de identidade do titular e sincronização segregada/autorizada.


### v0.2.38 — Consulta particular atualizada (demonstração local)

Administrador seleciona cliente fictício, toca em **Consulta temporária**, escolhe 15 ou 60 minutos, confirma entrega ao titular e gera acesso. O link funciona somente no computador do PDV em loopback; cliente consulta e atualiza saldo por botão. O código aleatório é mantido apenas por hash em memória, substitui o anterior e pode ser revogado. Reinício/encerramento invalida todos os códigos. Não armazena tokens no backup, URL de requisição, logs ou navegador. A consulta retorna somente loja, titular, saldo e parcelas em aberto; não retorna telefone, produtos, IDs internos, operador ou forma de pagamento. Revogação bloqueia consultas futuras e não apaga informações já visualizadas.
O modo LAN e o piloto gerenciado não permitem gerar nem consultar esses acessos. O modo online continua bloqueado até implementar identidade/consentimento/revogação institucional, sincronização segura e validar autorização específica. Nenhum cliente real, link externo ou abertura de porta.


### v0.2.39 — Laboratório de pagamento (GC07)

No menu Loja, abra o **Laboratório de pagamentos**. O simulador isolado oferece Pix, débito e crédito, aprovação, recusa, pendência, perda de comunicação após resposta e cancelamento de solicitação pendente. O mesmo código sempre consulta/reaproveita a mesma operação; dados divergentes são recusados. Resultado incerto impede nova tentativa até consultar a situação; uma aprovação simulada não registra venda ou movimento de caixa. Não registra número de cartão, credenciais, dinheiro, comprovantes reais ou integrações externas. A arquitetura prepara o contrato para futuros adaptadores TEF/POS, que ainda exigem homologação e autorização do estabelecimento e fornecedor.


### v0.2.40 — Estorno e conciliação de pagamentos simulados

Após confirmar uma aprovação fictícia no laboratório, teste estorno parcial/total, recusa e perda de comunicação. Durante resultado incerto, outro estorno ou nova simulação fica bloqueado até consultar o mesmo identificador. A quantia disponível nunca excede o pagamento original menos os estornos confirmados. Repetir um código não cria outra tentativa; mudar montante/identidade com mesmo código é recusado. O simulador não faz movimentação financeira, não grava vendas, não recompõe estoque e não chama provedor.


### v0.2.41 — Cadastro fiscal preparatório (GC08)

O administrador pode cadastrar, por produto, códigos NCM, CEST, GTIN e origem fornecidos pelo responsável fiscal. Todos opcionais, com validação de formato e dígito do GTIN, concorrência por revisão, escopo da loja, histórico e idempotência. Alterações na identidade comercial do produto sinalizam revisão. Custo, preço e estoque não são modificados; venda gerencial continua mesmo sem cadastro fiscal. O estado “informado” não certifica enquadramento tributário e não autoriza emissão. Não foram incluídos XML fiscal, chave de acesso, certificado digital, CSC, QR fiscal ou integração SEFAZ. Referência técnica: Portal Nacional NF-e/NFC-e, MOC e manuais vigentes (https://www.nfe.fazenda.gov.br/portal/consulta.aspx/listaConteudo.aspx?AspxAutoDetectCookieSupport=1&tipoConteudo=ndIjl+iEFdE%3D). Classificações, regimes e operações dependem de profissional qualificado e requisitos atuais do contribuinte.


### v0.2.42 — Conferência fiscal do catálogo

Na área Produtos, abra **Conferência fiscal do catálogo** para acompanhar o total de produtos ativos e os grupos “dados informados”, “incompletos” ou “revisar cadastro”. Busca e filtro mostram até 200 resultados sem truncar os totais; cada produto pode ser aberto para conferência. A alteração da identidade do produto sinaliza nova revisão. Não valida tributação, não gera documentos fiscais, não altera venda e não transmite dados. É uma ferramenta de preparação para trabalho do responsável fiscal.


### v0.2.43 — Perfil por segmento (GC09)

Na área Loja, o administrador escolhe o tipo de estabelecimento: comércio geral, mercado, pet shop, agropecuária, construção, farmácia, água/gás, autopeças, oficina/borracharia/metalurgia, beleza ou alimentação. O perfil persistido por loja apresenta atalhos adequados para recursos existentes e explicita o que ainda depende de homologação ou módulo especializado. A alteração é auditada e idempotente; não altera vendas, permissões, estoque, caixa, tributação ou integrações. Nenhuma regra de farmácia, vasilhame, entrega, oficina, restaurante ou salão foi automaticamente habilitada. AnnA Auto/Food/Beauty Pro permanecem projetos especializados independentes.


### v0.2.44 — Prévia do contrato de integração vertical

Na área Loja, **Prévia de integração com outros módulos** confere exemplos fictícios ou arquivo JSON de demonstração. Reutiliza o contrato de comanda Beauty Pro e prepara contrato de rascunho para AnnA Food/Auto. Valida origem, organização, loja, moeda, estado não registrado, chave de origem, quantidade e total. Não grava pedidos, vendas, preços, estoque, caixa ou documentos; repetir a leitura é seguro. Os contratos Food/Auto são propostas para implementação futura dos módulos, não conexão ativa. A prévia online usa somente memória da sessão e não envia o arquivo; o piloto local usa apenas API loopback, sem upload externo. Nenhum encadeamento automático, cliente externo ou ativação de módulo.


### v0.2.45 — Instalador candidato para Windows

A compilação CI prepara um instalador NSIS x86 ou x64 com Python/SQLite/criptografia embutidos, sem dependência de instalação separada. Instala por usuário em pasta de versão separada; cria atalho e desinstalador, não abre portas ou instala serviço. Desinstalação remove somente arquivos conhecidos do aplicativo, preservando arquivos adicionais e o banco padrão em %USERPROFILE%/.anna-gc-piloto. O instalador é candidato de homologação, não assinado e sem validação física em máquinas da loja. A publicação do código e os testes automatizados não substituem aceitação de equipamentos ou autorização para operação comercial. A distribuição definitiva ocorrerá após conferência do pacote.

Documentação do candidato: [manual operacional e fluxos](docs/MANUAL-OPERACIONAL.md) · [checklist de homologação](docs/HOMOLOGACAO.md).

## Assistente de instalação (v0.2.46)
Na primeira abertura escolha **Computador único**, **Servidor + caixa** ou **Somente caixa**. O modo cliente abre o servidor HTTPS privado sem criar banco local; os outros modos utilizam a base local já existente. Encerre a versão anterior, faça backup e use `CONFIGURAR-PDV.cmd` para alterar a configuração. A instalação não cria certificados confiáveis nem regras de firewall; a preparação TLS/rede deve ser feita pelo responsável técnico. Veja [roteiro do assistente](docs/ASSISTENTE-INSTALACAO.md) e [qualificação de múltiplos PDVs](docs/HOMOLOGACAO-MULTIPLOS-PDVS.md). Prévia visual: https://annaone.com.br/services/anna-gestao-comercial/web/setup.html (não executa instalação). Somente dados fictícios.

## Contingência de reinício (v0.2.47)
Sessão invalidada após reinício do servidor: o carrinho sem envio é guardado no escopo de banco/operador/PDV antes de solicitar novo acesso; operação incerta permanece com o identificador original. Se a gravação falhar, preservar a aba e não recarregar até conseguir salvar. Consulte [roteiro de contingência](docs/CONTINGENCIA-INTERRUPCAO.md). Testes exercitam interrupção abrupta antes e depois do COMMIT e retorno de clientes; rede/energia/hardware reais ainda pendentes.

## Laboratório de sincronização entre lojas (v0.2.48)
Primeira etapa: projeção diária de vendas/devoluções minimizada, fila persistente independente, assinatura, confirmação, reenvio sem duplicação e consolidação por organização. Testes locais sintéticos e schema PostgreSQL ensaiado em PGlite; não há conexão de produção, alterações no Neon, autorização Master ou sincronização de estoques reais. [Roteiro técnico](docs/SINCRONIZACAO-LOJAS.md) e [prévia visual](https://annaone.com.br/services/anna-gestao-comercial/web/sync-lab.html).

## Piloto de banco central na nuvem (v0.2.49)
O handler de recebimento validou resumos Python-assinados contra PostgreSQL real no Neon, somente na branch de homologação. Três instalações sintéticas, confirmação assinada e idempotência, acesso SQL restrito; desativados os vínculos/role temporários após teste. Produção intacta. Worker público ainda desabilitado/não implantado. [Relatório de evidências e roteiro](docs/PILOTO-NUVEM.md).

## Controle Master de sincronização (v0.2.50)
Endpoint HTTPS dedicado e página Portal Master com restrições de origem, identidade e organização, controlo explícito/auditado do piloto fictício e segunda barreira SQL para ingestão. O deploy preserva `PILOT_ENABLED=false` até preparação/validação de credenciais restritas. Migração de controle apenas na branch Neon de homologação. [Roteiro](docs/CONTROLE-MASTER-SYNC.md). Nenhum cliente real habilitado.
