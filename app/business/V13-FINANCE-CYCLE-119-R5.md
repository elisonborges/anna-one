# Etapa 5 — financeiro e tesouraria (119-r5)

- 086 adiciona recibo de 12 comandos financeiros, sem alterações nas linhas existentes. RLS forçada, papel proprietário e transação serializável obrigatórios. Mesmo identificador/conteúdo retorna recibo original; conteúdo divergente bloqueia. Hash sem valores, referências ou dados pessoais.
- A interface recupera o identificador pendente durante a sessão, sem armazenamento persistente. Apresentação de datas em DD/MM/AAAA; campos de data continuam ISO para API.
- Simulação isolada: obrigação R$ 100,01 em três parcelas de R$ 33,33/33,33/33,35. Baixa de principal R$ 20,00, desconto R$ 2,00, multa R$ 0,25 e juros R$ 0,50 resulta em movimento de R$ 18,75. Estorno repõe principal e lança movimento oposto. Transferência entre contas tem efeito líquido zero. Conferência admite diferença com motivo, anulação documentada e nova conferência.
- Renegociação preserva origem e transfere apenas saldo de R$ 95,01 para parcelas de R$ 47,50/47,51. Recorrência sequencial, bloqueio após encerramento, fluxo de caixa e indicadores gerenciais exercitados com SQL real.
- Nenhum envio, pagamento, cobrança, transação bancária, checkout InfinitePay ou lançamento real. Integração com adquirente e homologação contábil permanecem etapas separadas.
