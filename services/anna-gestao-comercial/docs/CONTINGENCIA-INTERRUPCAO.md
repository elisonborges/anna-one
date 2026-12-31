# AnnA Commerce v0.2.47 — contingência e retorno dos caixas

Somente homologação fictícia. Não alterar a base de dados real; não criar dois servidores ativos para a mesma loja.

| Situação | Comportamento esperado |
|---|---|
| Internet externa indisponível; LAN e servidor ativos | Os PDVs locais continuam vendendo, com estoque único e caixa separado. Pagamentos eletrônicos e fiscal dependem de suas próprias regras; não presumir aprovação. |
| Cabo/Wi-Fi de um terminal cai | Demais terminais continuam. Terminal desconectado guarda carrinho como rascunho, sem confirmar venda/recebimento. |
| Servidor reinicia ou encerra inesperadamente | Sessões anteriores são invalidadas. O carrinho ainda não enviado é preservado ao receber a solicitação de novo acesso; operação enviada sem confirmação conserva seu identificador. |
| Processamento interrompido antes de confirmar a transação SQLite | A transação inteira é descartada. Repetir o mesmo identificador após conferir permite um único lançamento. |
| Transação confirmada, mas resposta perdida | O mesmo identificador recupera o lançamento anterior. Não cobrar novamente. |
| Servidor original perdido | Usar a cópia criptografada em recuperação separada, isolar o original, conferir operações posteriores à última cópia e diferenças de caixa. Retomada de lojas reais exige autorização própria. |

### Operador
1. Não feche a aba quando houver operação incerta. Não limpe os dados do navegador nem use outro código de venda para a mesma compra.
2. Quando solicitado, entre novamente com o mesmo operador e pareamento do mesmo PDV. O carrinho sem confirmação de envio vira rascunho e a operação já enviada aguarda recuperação. Se o armazenamento não conseguir guardar, a aplicação alerta e impede novo acesso que recarregaria a aba; mantenha-a aberta e libere espaço sem excluir dados do Commerce. Um código de operação não prova liquidação eletrônica.
3. Use **Recuperar operação anterior** ou **Rascunhos → Recuperar**, confira preços, itens, lote e pagamento. Só confirme uma venda após verificar os dados. Se entrou com outro perfil, saia desse acesso e volte ao operador/PDV originais; a operação incerta continua preservada.
4. Confira leitura parcial e fechamento individual; administração consulta relatório da loja. Se houver divergência, registre motivo/conciliação e não apague o histórico.

### Testes técnicos
`python -m unittest discover -s tests -p test_crash_recovery.py -v` cria um banco fictício e três clientes pareados via HTTPS loopback. Encerra abruptamente o processo de teste antes do COMMIT e depois do COMMIT (antes da resposta HTTP), verifica reversão total ou recuperação idempotente, invalidação de sessões, caixa independente, estoque, três vendas/recebimentos/auditorias/outbox exatos e integridade SQLite após reabertura. O código de injeção fica exclusivamente no teste, nunca no serviço instalado. `node tests/restart-browser.mjs` verifica dois navegadores, reinício do processo no mesmo endereço, rascunho preservado ao expirar sessão e recuperação da venda cuja resposta foi perdida. Nenhum equipamento, cobrança ou documento fiscal real é exercitado.

### Homologação física pendente
Executar o mesmo roteiro em dois ou mais computadores físicos de teste, simular queda da WAN e do cabo separadamente, reiniciar servidor de forma controlada e verificar recuperação após falha de energia em ambiente autorizado. Usar backup externo, alimentação protegida, teste de disco e rede; não afirmar que testes de processo equivalem a ensaio elétrico, garantia de disponibilidade ou recuperação de hardware perdido. Não expor o PDV na internet pública.
