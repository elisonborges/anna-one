# AnnA Food 0.0.13 — Recebimentos simulados e conciliação

- Caixa Master e operador de caixa com vínculo individual: conta individual ou mesa encerrada, total calculado na origem, valores parciais/múltiplas modalidades, saldo, quitação e estorno integral do lançamento. Histórico imutável, tentativa idempotente e isolamento por organização/unidade. Bloqueia excedente, registro em mesa aberta ou item da comanda separadamente, cancelamento ou nova divisão com saldo recebido.
- Commerce exibe conciliação de teste, sem transformar rascunho em venda. Sem pagamento eletrônico, movimentação financeira, emissão fiscal ou dados reais; qualquer lançamento é fictício.
- Migração 007 aditiva (RLS, chave estrangeira, índice de estorno único). Runtime SELECT/INSERT apenas. Aplicar em branch de validação antes da produção; preservar tabelas e registros anteriores.
