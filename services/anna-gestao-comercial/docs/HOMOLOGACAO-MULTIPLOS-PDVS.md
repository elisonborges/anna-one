# AnnA Commerce — expansão do servidor local

**Versão de referência: v0.2.45. Piloto exclusivamente fictício.**

Dois computadores são o cenário mínimo de uma loja com servidor e caixa no mesmo computador. A arquitetura não se limita a dois: o administrador cadastra cada terminal com código e pareamento próprios, e cada operador entra com sua identificação. O servidor mantém a única base de dados SQLite, sem compartilhamento do arquivo do banco em rede. Os outros terminais acessam o servidor por HTTPS na LAN autorizada. A internet não é requisito para vender e fechar caixa localmente.

| Configuração | Organização indicada |
|---|---|
| 1 computador | Servidor, caixa e administração no mesmo equipamento |
| 2–5 computadores | Servidor + PDV 01; demais caixas como clientes LAN |
| 6–10 computadores | Mesma arquitetura, preferir rede cabeada e acompanhar tempo de resposta |
| 11–20 computadores | Mesma arquitetura; avaliar servidor dedicado, alimentação protegida e desempenho real |
| Mais de 20 | Não é bloqueio de cadastro; dimensionar e homologar carga, hardware, rede e periféricos antes de liberar |

O servidor pode ser dedicado ou também ser caixa, dependendo de sua capacidade; nunca iniciar dois servidores independentes sobre o mesmo arquivo SQLite. Cada terminal tem sua abertura, sangria/suprimento, leitura parcial e fechamento; gestão central consolida por loja, PDV e operador. O estoque é compartilhado; estoque negativo não bloqueia venda.

## Capacidade e testes

Executar no ambiente de testes, **sem dados reais**:

```
python -m unittest discover -s tests -p test_scaled_checkout.py -v
```

Três simulações independentes, 5/10/20 clientes HTTPS com endereços loopback distintos, cada um pareado e autenticado, dez rodadas concorrentes de vendas de R$ 2,50 por cliente. Cada operação é repetida com o mesmo identificador para simular perda de resposta e evitar duplicidade. Testa leitura parcial, sangria, fechamento sem divergência, estoque único, isolamento de credenciais e relatórios individuais e consolidados, integridade SQLite e persistência após reabertura. Total: 350 vendas fictícias (R$ 875,00) e 350 replays sem segunda venda. Nenhuma transação financeira real. O tempo p95 é diagnóstico do ambiente de teste, não garantia de desempenho em hardware de loja.

A simulação não significa certificação de vinte computadores físicos, nem capacidade máxima. Não autoriza uso comercial, tráfego pela internet pública ou integração financeira/fiscal. Para implantação, seguir o [roteiro de dois PDVs](HOMOLOGACAO-DOIS-PDVS.md), repetindo cadastro, pareamento, teste de vendas, leitores e impressão para cada novo terminal. Testar rede real (switch, cabos, DHCP/reserva IP, certificado, firewall), desligamento apenas da WAN e perda de um cliente mantendo os demais operando; dimensionar o servidor em função da carga e do inventário de equipamentos. Se o servidor local ficar inoperante, preservar rascunhos nos terminais; após recuperação autorizada, revalidar operações antes de confirmar e nunca improvisar segundo banco ativo.
