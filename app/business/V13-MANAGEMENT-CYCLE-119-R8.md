# AnnA Business 1.2.0-dev.119-r8 — Controladoria e Contabilidade gerencial

- Oito comandos com recibo idempotente por proprietário e instituição, fingerprint SHA-256, atomicidade e transação serializável.
- Apropriações e orçamentos mantêm as revisões e os controles de competência fechada; novos gatilhos exigem isolamento serializável.
- Fechamentos preservam fotografia do diário mensal (quantidade de lançamentos/estornos e débitos/créditos por conta), além da fotografia de apropriação e orçamento. Fechamentos anteriores permanecem intocados.
- Diário gerencial: partidas dobradas, estorno imutável com referência ao original, lançamentos auditáveis; sem escrituração oficial, saldo inicial, apuração tributária ou pagamentos.
- Formulários compactos, tabela de movimentação por conta e datas brasileiras. Preserva a navegação com 68 telas/13 grupos.
- Homologação utiliza apenas empresas, operações e documentos fictícios em PGlite; nenhum dado de produção é criado. Validar antes de uso contábil oficial com profissional habilitado.
- Migração aditiva 089; preservar os gatilhos e as permissões anteriores. Sem novos serviços pagos.
