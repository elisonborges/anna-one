# AnnA Commerce — Manual operacional do piloto

**Versão de referência:** v0.2.45 (candidato) · **Escopo:** demonstração técnica exclusiva AnnA One.  
**Ambiente online:** https://annaone.com.br/app/gestao-comercial/  
**Identidade:** AnnA Commerce PDV, parte do ecossistema AnnA One.

> A prévia usa dados fictícios locais da sessão. O piloto instalado usa SQLite no computador. Nenhum deles é uma autorização de uso comercial, emissão fiscal, comunicação com adquirente, concessão de crédito ou acesso de clientes reais. O instalador candidato não substitui os testes físicos e a validação institucional.

## 1. Visão geral do fluxo

```mermaid
flowchart TD
 A["Portal AnnA One / Master"] --> B["Autorização e vínculo da organização"]
 B --> C{"Ambiente"}
 C -->|Prévia| D["Demonstração isolada"]
 C -->|Piloto local| E["Instalação por usuário · SQLite"]
 E --> F["Administrador local / operador cadastrado"]
 D --> G["Configurar loja e produtos fictícios"]
 F --> G
 G --> H["Abrir caixa (zero ou fundo)"]
 H --> I["Venda / orçamento / fiado"]
 I --> J{"Recebimento"}
 J -->|Confirmado manualmente| K["Registrar venda e movimentos"]
 J -->|Incerto| L["Preservar código / consultar antes de repetir"]
 L --> I
 K --> M["Comprovante gerencial · estoque · relatórios"]
 M --> N["Devolução ou título de fiado, se necessário"]
 N --> O["Leitura parcial ou fechamento"]
 O --> P["Conferência / backup protegido"]
 P --> Q["Recuperação separada, se necessário"]
```

O acesso institucional e comercial será governado pelo Portal AnnA One, por organização e loja, mediante autorização do Master. O modo gerenciado técnico está preparado para conceder licenças com escopo e validade, mas o emissor produtivo permanece bloqueado. Não existe vínculo automático com clientes externos. Na demonstração, o administrador local usa o endereço privado mostrado ao iniciar; outros operadores usam cadastro interno de demonstração.

## 2. Instalação e primeiro acesso

1. Para experimentar, abra a prévia online. Não é necessário instalar nada; os registros são fictícios e isolados da produção.
2. Para homologar o candidato Windows, escolha a arquitetura x64 ou x86 compatível com o computador.
3. Encerre o servidor local anterior normalmente; não inicie duas instalações sobre a mesma base.
4. O instalador candidato contém o runtime, SQLite e criptografia. Instala por usuário em pasta separada da versão e cria atalhos; não requer Python separado.
5. Abra AnnA Commerce PDV pelo atalho. Mantenha a janela do servidor aberta. O navegador mostra o endereço local.
6. Encerre com Ctrl+C na janela do servidor depois de fechar o caixa ou guardar um rascunho. Não desligue à força durante uma operação.
7. A base padrão fica em `%USERPROFILE%\.anna-gc-piloto\pilot.sqlite`. Não copie um banco em uso manualmente. Use a função de backup.
8. Para migrar uma instalação, faça backup antes. Verifique a versão, integridade e, se necessário, execute o procedimento de recuperação separada. Não reabra uma base atualizada com versão antiga.

O candidato é não assinado e ainda não homologado em computadores físicos da loja. Não desative proteções do sistema para executá-lo: a autorização institucional e a distribuição assinada, quando necessária, são pendências separadas.

```mermaid
flowchart TD
 A["Máquina e arquitetura conferidas"] --> B{"Já usa versão anterior?"}
 B -->|Sim| C["Fechar caixa e servidor · fazer backup"]
 B -->|Não| D["Instalar candidato por usuário"]
 C --> D
 D --> E["Abrir atalho do PDV"]
 E --> F["Acessar navegador local"]
 F --> G["Conferir base e versão"]
```

## 3. Perfis, acesso e configuração da loja

| Perfil | Responsabilidade |
|---|---|
| Master do Portal | Governança central, concessões, organizações, permissões e liberação futura |
| Administrador local | Identidade da loja, equipe, terminais, catálogo, compras, estoque, relatórios, backup e configurações |
| Operador de caixa | Rotinas de venda, seu caixa, orçamentos e fiado conforme permissões locais |
| Titular de fiado | Consulta particular limitada ao extrato protegido ou acesso local temporário de demonstração; não acessa administração |

Em **Loja**, configure nome e logomarca. A imagem é preparada no dispositivo e armazenada de forma local no piloto. Selecione segmento de comércio para sugestões e atalhos; isso não modifica regras de caixa, de venda ou fiscais. Cadastre os operadores necessários, proteja PIN e pareamento, não compartilhe o link privado do administrador.

O modo de dois ou mais PDVs em rede privada exige configuração apropriada, TLS, chave de pareamento e validação física. A demonstração não abre o servidor à internet. A consulta temporária particular é deliberadamente indisponível em LAN ou no modo gerenciado.

```mermaid
flowchart LR
 A["Administrador"] --> B["Cadastrar operador"]
 B --> C["Terminal e pareamento, quando aplicável"]
 C --> D["Operador entra"]
 D --> E{"Acesso válido e turno disponível?"}
 E -->|Não| F["Corrigir autorização ou encerrar turno anterior"]
 E -->|Sim| G["Rotina do caixa"]
```

## 4. Produtos, preço e estoque

Em **Produtos**, cadastre código de barras ou referência, nome, unidade de venda (unidade ou quilograma), custo e preço. O preço pode ser preenchido manualmente, por acréscimo percentual sobre custo ou margem, conforme a opção apresentada. Os valores históricos são preservados. Produtos já cadastrados podem ser editados; um preço atualizado não reescreve venda anterior.

Para produtos vendidos a peso, configure preço por kg; informe kg ou gramas no PDV e confirme o peso real. A leitura de etiquetas de peso requer configuração do padrão. Dispositivos que simulam teclado podem fornecer códigos; balanças seriais/USB e protocolos específicos ainda exigem testes físicos.

Em **Estoque**, consulte saldo e histórico. Registre ajustes com justificativa ou uma conferência de quantidade física. Estoque zero/negativo de produto comum não impede a venda; o sistema alerta para posterior conferência. Lotes, validade e seleção física devem ser informados quando aplicáveis. Não invente lote, saldo ou validade.

```mermaid
flowchart TD
 A["Cadastrar ou selecionar produto"] --> B{"Unidade de venda"}
 B -->|Unidade| C["Quantidade inteira"]
 B -->|Peso| D["Preço por kg · confirmar peso"]
 C --> E["Custo e preço de venda"]
 D --> E
 E --> F["Salvar cadastro e histórico"]
 F --> G{"Divergência de estoque?"}
 G -->|Sim| H["Contagem e justificativa"]
 G -->|Não| I["Operação normal"]
 H --> I
```

## 5. Compras e entrada por NF-e XML

1. Abra **Compras** e informe o fornecedor.
2. Escolha os produtos e as quantidades, unidade, custo e referência de compra opcional.
3. Se possuir XML de NF-e de compra, importe o arquivo autorizado; confira a vinculação dos produtos, unidade, peso e custos. A referência não é uma emissão fiscal.
4. Confira o total e registre a entrada. Referência repetida pelo mesmo fornecedor é protegida contra duplicação.
5. Use estoque/histórico para conferir as entradas; altere preço de venda somente quando for necessário.

```mermaid
flowchart TD
 A["Fornecedor / referência opcional"] --> B["Itens e quantidades"]
 B --> C{"Importar XML de compra?"}
 C -->|Sim| D["Conferir correspondência e unidades"]
 C -->|Não| E["Informação manual"]
 D --> F["Revisar custos e total"]
 E --> F
 F --> G["Confirmar entrada idempotente"]
 G --> H["Estoque e histórico"]
```

## 6. Abertura, leitura parcial e fechamento do caixa

Em **Caixa**, informe o fundo inicial, inclusive R$ 0,00. Confirme o terminal e operador antes de abrir. Apenas um turno por caixa/operador conforme as regras locais.

No decorrer do expediente, veja o saldo esperado, formas de recebimento, vendas, devoluções, sangrias e suprimentos. Registre cada retirada ou entrada de dinheiro com valor e justificativa; não confunda recebimento eletrônico com dinheiro físico.

Para encerrar, faça a contagem real do numerário, compare com o esperado e registre a contagem. A diferença permanece registrada, sem correção automática. Imprima as leituras gerenciais conforme necessidade. Relatórios por turno, PDV e operador preservam histórico; não reabra ou altere um turno encerrado.

```mermaid
flowchart TD
 A["Abertura: operador, PDV e fundo"] --> B["Turno aberto"]
 B --> C["Vendas, recebimentos, devoluções"]
 C --> D["Sangria ou suprimento se necessário"]
 D --> E{"Continuar jornada?"}
 E -->|Sim| F["Leitura parcial"]
 F --> B
 E -->|Não| G["Contar numerário real"]
 G --> H["Comparar com saldo esperado"]
 H --> I["Registrar diferença e encerrar"]
```

## 7. Frente de caixa (PDV)

1. Abra o turno. Informe o código ou use busca; o leitor de código funciona quando o equipamento se comporta como teclado.
2. Confira o produto, quantidade, peso quando houver, preço e total. Ajuste ou retire itens antes de finalizar.
3. Se houver lote controlado, confira os lotes físicos e quantidades.
4. Clique para pagar. Informe forma(s) de pagamento, valor recebido e troco quando aplicável.
5. Confirme somente depois de verificar o pagamento efetivo no equipamento ou dinheiro. Pix/cartão no piloto são registros manuais; nenhuma cobrança eletrônica é executada.
6. O sistema registra venda, movimentos e pagamento informado em transação. Use código do comprovante gerencial para consulta e segunda via, sem repetir venda.
7. Se a conexão falhar após a confirmação, preserve o código da operação e use a recuperação da mesma operação. Não crie outra venda para "tentar de novo".

```mermaid
flowchart TD
 A["Caixa aberto"] --> B["Ler / buscar produto"]
 B --> C["Quantidade, peso e lotes"]
 C --> D["Revisar carrinho"]
 D --> E["Formas de pagamento e troco"]
 E --> F{"Recebimento conferido?"}
 F -->|Não| D
 F -->|Sim| G["Confirmar uma única operação"]
 G --> H{"Resposta recebida?"}
 H -->|Sim| I["Registrar comprovante gerencial"]
 H -->|Não| J["Consultar / recuperar mesmo código"]
 J --> I
```

## 8. Orçamento, devolução e reembolso

**Orçamento:** selecione os itens, informe validade, confira preços e salve. A conversão em venda respeita a vigência e revisão dos itens; alterações exigem conferência. Orçamento sozinho não movimenta caixa ou estoque.

**Devolução:** localize a venda, selecione itens e quantidades, informe motivo, confirme se voltam ao estoque, confira devoluções anteriores e a forma de restituição. O piloto registra estornos gerenciais; não aciona adquirente nem operação fiscal. Não devolva valor maior que o saldo da venda original. Se houver fiado, o saldo e eventuais valores pagos são conferidos segundo o fluxo existente. O histórico original permanece.

```mermaid
flowchart TD
 A["Orçamento"] --> B["Itens, preço e validade"]
 B --> C{"Converter em venda?"}
 C -->|Não| D["Preservar ou cancelar orçamento"]
 C -->|Sim| E["Revalidar condições e pagamento"]
 E --> F["Venda registrada"]
 F --> G{"Devolução solicitada?"}
 G -->|Sim| H["Localizar venda e saldo devolvível"]
 H --> I["Conferir item, retorno físico e restituição"]
 I --> J["Registrar estorno gerencial sem apagar origem"]
 G -->|Não| K["Histórico permanece"]
```

## 9. Caderninho Digital

Cadastre cliente com nome e contato quando necessário. Pesquise pela identificação própria no caixa, evitando confundir homônimos. Na venda, selecione o cliente para o valor em fiado e informe vencimento quando aplicável.

Em **Fiado**, consulte pendências e histórico. Para migrar o caderninho antigo, o administrador pode registrar o saldo anterior líquido conferido na data de corte; não cria venda fictícia nem altera estoque. Correções e reversões mantêm trilha. Ao receber, use caixa aberto, confirme valor, forma e saldo; recibos parciais/integrais são registrados, com saldo zero saindo da relação de pendências sem apagar histórico.

```mermaid
flowchart TD
 A["Identificar cliente"] --> B["Venda a prazo / saldo anterior conferido"]
 B --> C["Pendência registrada"]
 C --> D["Consultar saldo e histórico"]
 D --> E["Recebimento parcial ou total"]
 E --> F{"Saldo restante?"}
 F -->|Sim| D
 F -->|Não| G["Quitado; histórico preservado"]
 D --> H["Extrato particular protegido"]
```

### Extrato particular
O administrador pode imprimir o extrato gerencial ou gerar arquivo criptografado. Entregue somente ao titular; use canais separados para arquivo e código. O visualizador abre o arquivo no aparelho, sem enviar dados a servidor. É uma fotografia do saldo na emissão, não consulta em tempo real nem documento de cobrança. Arquivo já entregue não pode ser revogado.

No piloto local exclusivo, o administrador pode criar código temporário de 15 ou 60 minutos, confirmar titularidade e consultar saldo atualizado no próprio computador. Um novo código substitui o anterior; pode revogar e o reinício do servidor invalida todos. A consulta remota produtiva requer identidade do titular, sincronização segura e autorização específica.

## 10. Continuidade sem internet

A operação no computador local usa SQLite e não depende da nuvem. Se o servidor local ou rede entre PDVs falhar, o sistema não considera uma nova venda confirmada. O catálogo minimizado pode ser consultado offline quando uma cópia válida da sessão estiver disponível; o carrinho é guardado como rascunho no acesso do operador/PDV/instalação.

- Preserve a sessão. Não apague armazenamento, não troque de operador para recuperar uma operação incerta.
- Após reconexão, recupere o rascunho, confira preços e quantidades e só então finaliza.
- Se uma operação já foi confirmada no servidor, o código permite recuperá-la sem duplicação.
- Em caso de recuperação de backup, um código mínimo de conferência permite verificar se a operação constava da cópia. Ausência na cópia não prova que a venda não aconteceu depois do backup: confira comprovantes e registros.

## 11. Backup e recuperação segura

O administrador gera uma cópia cifrada com duas chaves independentes. Guarde as chaves em locais separados e protegidos, sob responsabilidade das pessoas autorizadas. Não envie chaves por canal público. Mantenha cópia em mídia externa/local institucional, verifique que as duas chaves abram uma cópia de teste.

Se o computador original falhar:
1. Use a ferramenta de recuperação e uma das chaves para criar **novo arquivo selado**; nunca substitua a base original.
2. Confira integridade, escopo, última venda e caixas abertos.
3. Se houver operação incerta, confira seu código, registros, comprovantes e movimentos feitos após o backup.
4. Na demonstração, conferência de caixa aberto em cópia separada exige isolamento do servidor original, conciliação e dinheiro contado. Diferenças são preservadas.
5. A retomada de demonstração cria outro arquivo com nova identidade, somente após conferência e confirmação de que não há caixas abertos. Não inicia o servidor automaticamente.
6. Instalação gerenciada e cenários reais permanecem dependentes de autorização, validação institucional e procedimento formal de recuperação.

```mermaid
flowchart TD
 A["Backup cifrado"] --> B["Recuperar com uma chave"]
 B --> C["Nova cópia selada"]
 C --> D["Integridade / loja / última venda / caixas"]
 D --> E{"Caixa aberto ou operação incerta?"}
 E -->|Sim| F["Conferir dinheiro e comprovantes, sem apagar histórico"]
 F --> C
 E -->|Não| G["Confirmar isolamento original · demonstração"]
 G --> H["Nova cópia para retomada"]
 H --> I["Servidor principal preservado"]
```

## 12. Relatórios e indicadores

Em **Relatórios**, selecione datas e filtros de PDV/operador disponíveis. Veja vendas brutas, devoluções, líquido, custos e margens gerenciais, pagamentos, recebimentos de fiado, produtos mais vendidos e estoque negativo. Não confunda margem gerencial com apuração tributária. Exporte quando a tela disponibilizar CSV completo e guarde relatórios em local autorizado. Não há envio automático ao contador ou órgão fiscal.

```mermaid
flowchart TD
 A["Selecionar período e filtros"] --> B["Apurar vendas e recebimentos"]
 B --> C["Separar devoluções, custos e margem"]
 C --> D["Conferir por operador / PDV / produto"]
 D --> E{"Exportação disponível e completa?"}
 E -->|Sim| F["Salvar relatório gerencial autorizado"]
 E -->|Não| G["Refinar filtros e revisar na tela"]
```

## 13. Preparação fiscal e laboratório de pagamentos

Cadastre NCM, CEST, GTIN e código de origem **somente quando fornecidos pelo responsável fiscal**. Os campos são opcionais. A verificação de formato e dígito não valida tributação. Use a conferência fiscal do catálogo para organizar dados faltantes ou que precisam de revisão quando a identidade do produto mudou.

Comprovante gerencial não é NF-e, NFC-e, DANFE nem cupom fiscal. Não se deve usar a rotina de venda offline como contingência fiscal sem autorização e requisitos específicos. A emissão depende de enquadramento do contribuinte, documentação vigente, credenciais e homologação do fornecedor/SEFAZ/contador.

No **Laboratório de pagamentos**, simule Pix, débito, crédito, incerteza, consulta, cancelamento e estorno. Um código repetido não cria uma segunda tentativa. O laboratório nunca registra venda, movimenta dinheiro ou chama a operadora. Só serve para validar o comportamento de integração futura.

```mermaid
flowchart TD
 A["Selecionar produto"] --> B["Informar códigos fornecidos pelo fiscal"]
 B --> C{"Formato compatível?"}
 C -->|Não| D["Corrigir ou manter pendente"]
 C -->|Sim| E["Salvar dados preparatórios"]
 E --> F["Conferir catálogo e revisões"]
 F --> G["Validar com responsável fiscal"]
 G --> H["Emissão bloqueada até homologação"]
```

```mermaid
flowchart TD
 A["Simular método e valor fictício"] --> B["Solicitação com código único"]
 B --> C{"Resposta simulada"}
 C -->|Aprovado| D["Confirmação fictícia"]
 C -->|Recusado| E["Sem cobrança"]
 C -->|Incerto| F["Consultar mesmo código"]
 F --> C
 D --> G{"Estorno simulado?"}
 G -->|Sim| H["Conferir limite e código do estorno"]
 H --> I["Se incerto, conciliar antes de novo estorno"]
 G -->|Não| J["Encerrar simulação"]
```

## 14. Segmentos e integrações

O tipo de comércio pode orientar o administrador para produtos por peso, lotes, orçamento, fiado, compras e estoque. O núcleo é único: não há bancos e vendas duplicados por segmento.

Beauty Pro, Food e Auto têm experiências próprias. O laboratório de rascunhos permite conferir um exemplo fictício de comanda/pedido/ordem de serviço, com escopo, origem e total. Não registra venda, estoque, pagamento ou documento fiscal. Os contratos Food/Auto precisam ser implementados nos respectivos módulos antes de qualquer conexão ativa. 
AnnA Business continua sendo a referência de contratos, licenciamento e gestão central do ecossistema; Portal controla acessos e Connect é o caminho de integrações futuras.

```mermaid
flowchart LR
 A["Beauty / Food / Auto"] --> B["Rascunho compatível"]
 B --> C["Conferir origem, loja e total"]
 C --> D{"Validação técnica"}
 D -->|Inválido| E["Recusar sem gravar"]
 D -->|Válido| F["Exibir prévia somente leitura"]
 F --> G["Integração real aguarda homologação"]
```

## 15. Checklist do responsável antes de uso operacional

- [ ] Conferir instalação/arquitetura em computadores de teste, desempenho e espaço.
- [ ] Conferir acesso administrador/operador, bloqueios e reabertura normal.
- [ ] Conferir teclado, leitor, balança, impressora e rede local com dois PDVs quando aplicável.
- [ ] Simular abertura, venda, fiado, recebimento, devolução, leitura parcial, fechamento e cópia recuperável.
- [ ] Conferir catálogo, lotes, dados fiscais com responsável técnico e contador.
- [ ] Obter autorização do Master para piloto gerenciado e liberar apenas organização/loja autorizada.
- [ ] Homologar provedor de pagamento e procedimentos de conciliação/estorno sem usar dados reais de cartão nos testes.
- [ ] Homologar NF-e/NFC-e/fiscal com profissional e autoridade competente antes de emissão real.
- [ ] Validar proteção de dados, consentimento de clientes, armazenamento de backups e recuperação em outro computador.
- [ ] Registrar aceitação formal e versão instalada antes da operação comercial.

## 16. Orientação para problemas

| Situação | Procedimento seguro |
|---|---|
| Código não encontrado | Confira leitor, código, unidade e cadastro; não atribua produto errado |
| Estoque negativo | Registre a venda normal quando aplicável e confira estoque físico/entrada posteriormente |
| Pagamento incerto | Não cobre novamente. Consulte a situação com o mesmo código e comprovante |
| Caixa ocupado | Retorne ao operador/terminal original e confira o turno antes de trocar |
| Internet indisponível | O modo local continua; se o servidor local falhar, guarde rascunho e não confirme sem servidor |
| Backup não abre | Confira arquivo e outra chave; preserve original, não use ferramenta de terceiros com dados reais |
| Impressora/balança não funciona | Teste equipamento e driver autorizados; não considere homologado sem teste físico |
| Código fiscal incompleto | Confira com responsável fiscal; a rotina gerencial não é autorização fiscal |

**Referências técnicas:** [Portal Nacional NF-e/NFC-e — manuais](https://www.nfe.fazenda.gov.br/portal/consulta.aspx/listaConteudo.aspx?AspxAutoDetectCookieSupport=1&tipoConteudo=ndIjl+iEFdE%3D), [documentação NSIS](https://nsis.sourceforge.io/Docs/Chapter1.html). Confirmar requisitos vigentes com os responsáveis habilitados.
