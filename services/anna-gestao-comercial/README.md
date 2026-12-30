# AnnA Commerce — v0.2.4 (GC-03, piloto técnico)
Base do Plano Diretor AO-GC-PD-001 v1.0, 29/12/2026. Módulo comercial operacional, não substitui AnnA Business. 
**Este pacote é um piloto exclusivamente fictício, sem liberação de lojas, emissão fiscal, pagamento real ou cobrança.** Não use informações de clientes.
 
## Pacote portátil para Windows

**Atualização desde v0.1.x:** encerre o piloto anterior (inclusive o terminal) antes de extrair e abrir a nova versão em outra pasta. Na abertura o banco v1 é copiado pela API de backup SQLite para arquivo único `.pre-v020-*.sqlite` e recebe somente tabelas e índices aditivos, com validação de integridade da cópia. A versão antiga rejeita o banco atualizado para evitar gravar em schema incompatível. Preserve a cópia; não substitua o banco ativo sem conferência autorizada.
O ZIP portátil contém Python oficial embutido, SQLite e aplicação. Extraia todo o pacote e abra `INICIAR-PDV.cmd`, sem instalar Python ou baixar dependências durante a execução. Escolha x64 ou x86 de acordo com seu Windows (sistemas antigos fora de suporte não homologados). O caminho do banco não muda. O empacotamento reproduzível fica em `packaging/build_windows.py`, com SHA-256 oficial verificado de Python 3.14.11. O workflow Windows verifica integridade, inicializador e testes no interpretador embutido. Não é ainda o instalador definitivo nem liberação comercial.

## Identidade visual da loja (v0.2.3)
Nome oficial aprovado: AnnA Commerce; frente de caixa AnnA Commerce PDV. Área Loja permite editar nome comercial (até 80 caracteres) e logomarca PNG/JPG/WebP; a imagem é redimensionada para PNG 96 × 96 no próprio dispositivo, sem upload externo. Nome e imagem são armazenados localmente e isolados por organização/loja, com fallback de inicial e sem alteração dos registros comerciais. A prévia usa somente sessionStorage. A configuração é uma função administrativa do piloto de operador único; a separação de permissões reais depende do provisionamento GC-01. Nenhuma migração de esquema foi necessária.

## Prévia online contínua (v0.2.4)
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

A aplicação é local, vinculada a 127.0.0.1, sem CORS e autenticada por token temporário gerado a cada execução (fragmento de URL, não logado pelo HTTP); usa somente um operador, loja e organização fictícios. O acesso por URL/token é exclusivamente para validar o MVP. Login central Portal, provisionamento offline assinado, perfis operacionais reais, credenciais individuais e revogação são requisitos anteriores ao piloto com terceiros. Não publicar o servidor na LAN/Internet nesta versão.
 
## Conferência e histórico de estoque (v0.2.4)
- Área Estoque: pesquise pelo nome ou código e confira o saldo, registre quantidade física e motivo obrigatório. O servidor verifica a versão do histórico de movimentações e do cadastro; se houver mudança durante a contagem, exige nova consulta e conferência. Qualquer diferença gera movimento compensatório, nunca apaga o movimento original. Contagem exata conserva a evidência sem adicionar movimento zero.
- Histórico filtrável por produto, tipo e período de até 31 dias; 200 registros por consulta, aviso explícito se houver mais resultados, CSV gerencial apenas para consulta não truncada. Vendas, entradas, ajustes e contagens mostram data de Brasília, motivo, referência e operador/PDV quando registrado. Estoque negativo permanece válido, inclusive após venda.
- Migração SQLite v2 para v3 aditiva, com cópia consistente `.pre-v024-*.sqlite` verificada antes da mudança. Para v1 direto à v3 mantém-se o backup `.pre-v020-*.sqlite`. Encerre o piloto anterior antes de atualizar; versões antigas rejeitam schema novo. Contagens e movimentos são transacionais e idempotentes. A prévia conserva os saldos da aba antiga e indica que seu histórico detalhado começa nesta atualização.
- Conferência por produto disponível no piloto, sem login produtivo. Inventário em lotes/campanhas, XML e devoluções ainda pendentes.

## Gestão de compras, formação de preços e relatórios (GC-03 inicial)
- Compras: fornecedor, nota fiscal de compra opcional como referência (não emissão nem validação fiscal), itens, quantidade decimal, custo unitário; confirmar gera entradas atômicas no estoque e histórico de compras. Documento repetido pelo mesmo fornecedor é bloqueado. Atualizar custo cadastrado é opcional, nunca altera o preço de venda. NF sem vínculo no cadastro de produtos continua permitida.
- Produtos: preço direto em R$, acréscimo (markup) ou margem sobre venda. O servidor calcula e valida o preço; custo e preço históricos das vendas anteriores não mudam.
- Relatórios: até 31 dias (horário de Brasília), filtro por PDV e operador, vendas, meios registrados manualmente, custo histórico, margem bruta, ranking até 100 produtos, saldo negativo atual, CSV gerencial com proteção de células de texto. A lista de compras tem até 200 entradas por consulta; busca por período. Os totais de venda não são liquidação financeira real.
- Ainda não há importação XML, reversões, inventário em lotes ou fiado; não confundir referência da NF com emissão fiscal. Não há sincronização ou autenticação produtiva.

## Limites técnicos e auditoria (GC-00)
- Portal/Master mantém identidade, concessões e escopo de organização; não criamos login paralelo produtivo. Loja local mantém sua atividade. Nenhuma migration ou concessão em Neon/Portal foi aplicada.
- Business: `app/business/db/011-catalog.sql` e 012 (catálogo e preços centrais), 021/024 (liquidação/fluxo), 041–043 (estoque central), 032–034 e 097 (fiscal), 079 (concessão), 084/086/087/088 (comandos idempotentes). Gestão não replica razão contábil/licenças; diário local e outbox ainda sem transporte, para integração futura explicitamente autorizada.
- Connect: `connect/registry.json`, catálogo 0.7.2, é a fonte do mapa de integrações. Outbox local grava eventos versionados mas sempre `local_only`; não envia, nem registra contratos/integrações ativas.
- Beauty Pro: `services/anna-barber/src/readiness.mjs` exporta `anna.commercial.attendance-draft.v1`, com escopo, chave idempotente, serviços, totais, estado draft_only e sem pagamento/fiscal. O piloto implementa apenas validador puro de prévia de comanda (sem gravação, importação real ou baixa); mapeamento autenticado UUID organização/unidade para loja será necessário.
- SQLite: transação BEGIN IMMEDIATE, WAL e synchronous FULL, foreign keys e escopo composto loja/organização. Venda, itens congelados, pagamento, estoque, comando idempotente, outbox e auditoria são uma única transação. Quantidades em milésimos; dinheiro em centavos inteiros, arredondado por linha. Não zerar saldo negativo. Repetição do mesmo código devolve a mesma resposta; colisão com outro conteúdo é rejeitada. A interface mantém o comando incerto para recuperação manual (não gera nova venda); o identificador do banco impede reenvio a outro banco. Perda total do armazenamento do navegador exige conferência antes de reiniciar operação.
- Cadastro e movimento de estoque sem NF são previstos para o piloto. Múltiplos pagamentos e troco estão implementados no domínio, mas na tela inicial há uma forma por venda. Não há TEF, Pix real, fiado, impressão fiscal ou sincronização ativa. O comprovante é gerencial, impressão pelo navegador, não homologação física.
- Não há exclusão de venda/estoque nem alteração retroativa de preços de venda. Reversões/estornos, importação XML e inventário em lotes são próximas etapas, não procedimentos improvisados.

## Testes
`python -m unittest discover -s tests -v`. Testes browser: `npm ci` (dependência de desenvolvimento apenas), `npx playwright-core install chromium`, `npm run test:browser`. CI automatiza. Benchmark opcional: `python tests/benchmark.py` (20 mil produtos, mil vendas e fechamento; medida sintética, não certifica PC fraco). Os testes usam apenas banco temporário e localhost. Nenhuma chave/conta externa.
 
## Próximas entregas
GC-01: completar provisionamento e permissões Portal/Master com concessão piloto, recebíveis e contratos autenticados. GC-02: homologar pacote nativo Windows x86/x64, startup, operador individual e desempenho em PC fraco; revisão/resgate de comandos incertos. GC-03: gestão local, compras e XML com prévia, estoque/relatórios/orçamentos e devolução; GC-04 fiado; GC-05 LAN e sincronização/backup; GC-06 hardware/instalador; GC-07 pagamentos sandbox; GC-08 fiscal; GC-09 verticais; GC-10 homologação. Nenhum custo, emissão ou liberação de terceiros sem autorização específica.
