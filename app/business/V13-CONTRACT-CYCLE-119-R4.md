# Etapa 4 — ciclo contratual e licenciamento (119-r4)

- A migração 085 é aditiva: mantém catálogo, propostas, contratos e direitos existentes. Corrige a função 074 que não enviava `created_by` ao inserir oferta.
- Doze operações de contratos, aditivos, direitos, alocações, ofertas, propostas de oferta, promoções e revogação recebem recibos idempotentes com RLS, ator, escopo e hash; não armazenam conteúdo pessoal. Uma proposta de oferta inclui somente seu identificador, código e total.
- Oferta congelada determina módulo/código e quantidade da licença; ofertas encerradas impedem novas propostas, mas preservam propostas já geradas.
- O painel identifica o módulo contratado e impede sua substituição. Vigência da licença não muda automaticamente no aditivo. Revogação/suspensão e liberação continuam auditadas.
- Proprietário decide aprovações, formalizações, direitos e alocações; equipe de cadastro autorizada pode elaborar minuta e submissão/aditivo. Direitos comerciais não são permissões operacionais. O fluxo já existente de revisão Master/Connect/Display continua separado; nenhuma concessão real é feita.
- Não aciona InfinitePay, não emite documento fiscal e não envia cobrança. A futura homologação com dados reais requer empresa, cliente, contrato e autorização documentados.
- Teste SQL isolado de combo, cupom/cortesia, proposta congelada, pedido, contrato, assinatura registrada, vigência, renovação, revogação e isolamento de escopo; regressão dos contratos de integração existentes.
