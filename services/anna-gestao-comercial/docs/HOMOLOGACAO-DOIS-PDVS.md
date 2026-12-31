# AnnA Commerce PDV — piloto com dois caixas ligados por cabo

**Candidato técnico v0.2.45. Somente dados fictícios até homologação e autorização.**

## 1. Topologia prioritária

```
PDV 01 (servidor + caixa + administração)
  Banco SQLite local — único banco da loja
  Servidor HTTPS local do Commerce
          |
     Switch/roteador LAN (cabo Ethernet; internet não necessária)
          |
PDV 02 (segundo caixa, navegador existente)
  Acessa servidor HTTPS e autentica operador/terminal próprios
```

O segundo caixa não instala outro banco e não abre uma pasta de rede com o arquivo SQLite. Não é necessário contratar hospedagem para a operação da loja. O servidor permanece ligado enquanto houver atendimento. Se só a internet cair, os dois caixas continuam usando a rede local; se o servidor ou o cabo falhar, o caixa desconectado pode preservar rascunhos, mas não confirmar vendas nem pagamentos até reconectar e revalidar. Não fazer promoção automática de um segundo servidor.

## 2. Preparação física (a executar com o responsável da loja)

1. Instale o candidato correspondente ao Windows do computador 01; preserve a base e o backup da versão anterior. Não use dados reais no piloto.
2. Conecte os dois PCs ao mesmo switch/roteador; confirme IP privado reservado para o servidor e sub-rede da loja. Um roteador pode manter a LAN sem conexão WAN. Não altere o roteador de clientes ou abra portas públicas.
3. O responsável técnico prepara certificado TLS com SAN do IP reservado, chave protegida no servidor, confiança validada em ambos os PCs e firewall limitado à sub-rede autorizada. Nunca ignorar aviso HTTPS. Não transferir a chave privada ao PDV 02.
4. Inicie `INICIAR-PDV.cmd` na instalação do computador 01 com os parâmetros abaixo, substituindo todos os valores ilustrativos pelos efetivamente preparados. Não inicie uma segunda instância sobre o banco ativo.

```cmd
INICIAR-PDV.cmd --lan-address 192.168.1.20 --lan-network 192.168.1.0/24 --tls-cert "C:\Commerce\certificado.pem" --tls-key "C:\Commerce\chave.pem"
```

5. Abra o link privado de administrador somente no servidor. Em Loja → Operadores e Terminais, cadastre dois operadores e dois terminais PDV-01 e PDV-02, com PINs e chaves de pareamento independentes. Encerre a sessão administrativa e use o operador do PDV 01 para vendas. Para administração, mantenha o acesso privado no próprio servidor, preferencialmente em sessão separada.
6. No computador 02, abra o endereço HTTPS **sem** o fragmento `#acesso` (exemplo: `https://192.168.1.20:8787/`). Informe somente credenciais do operador e pareamento desse caixa. Nenhuma credencial administrativa, arquivo de banco ou chave TLS vai para o computador 02.

A configuração inicial explícita é necessária na versão candidata. A instalação padrão inicia apenas em localhost; não muda firewall ou confiança TLS automaticamente.

## 3. Roteiro de aceitação a executar com produtos fictícios

- Abra PDV 01 com fundo R$ 0,00 e PDV 02 com R$ 100,00. Confira turnos independentes.
- Cadastre estoque de um produto de R$ 2,50 e realize vendas simultâneas. Confira o saldo único e o relatório individual por operador/PDV.
- Em uma venda, simule perda da resposta e repita o mesmo código de operação. Deve existir apenas um lançamento.
- Desconecte somente a WAN mantendo a LAN; repita vendas e contas nos dois PCs. Não use pagamentos eletrônicos reais.
- Desconecte o cabo do PDV 02 e verifique indicação de falha; preserve carrinho em rascunho. PDV 01 continua vendendo. Reconecte e confira preço/estoque/operação antes da confirmação, sem duplicidade.
- Teste sangria, leitura parcial e fechamento individual. No PDV 01 administrador, tire também o relatório consolidado da loja.
- Encerre o servidor de forma normal, reinicie e confira histórico, saldo e turnos. Execute backup protegido e restaure em cópia separada, sem sobrescrever a base ativa.
- Valide impressão e leitor de cada caixa fisicamente. Teste um período de operação em computador de baixo desempenho.

## 4. Evidência automatizada

`python -m unittest discover -s tests -p test_dual_checkout.py -v`

O teste HTTPS usa dois endereços de loopback, simula o console do servidor e um segundo terminal, ambos autenticados e pareados, sem abrir porta em rede física. Envia 30 pares de vendas concorrentes (60 vendas de R$ 2,50; R$ 150,00 de faturamento fictício), repete cada identificador, verifica estoque único, limites administrativos, separação de turno, sangria, fechamento sem diferença, relatório consolidado e integridade do SQLite após reabertura. Não substitui teste de cabo, energia, firewall, Windows físico, confiança de certificado, impressora, permissões institucionais ou sincronização pela internet.
