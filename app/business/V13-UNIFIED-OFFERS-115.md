# Incremento 115 — catálogo comercial unificado (candidato)
Derivado do 114, commit f8adab8c95acac87b9550d089bc20c4a0afa2471. Complemento 07, integração Display. Migração 074 aditiva após 071–073. Sem publicação ou migração oficial.
- Reutiliza catalog_items, price_lists, price_entries, companies e módulo Master. Planos de um item; combos de 2–20 itens; quantidades, vigência inclusiva, desconto em pontos-base.
- Cupons e cortesias administrativos, sem resgate. Cortesia exige 100%. Revogação da oferta preserva histórico. Código único por empresa; nova versão por novo código. Revogação individual de promoção futura.
- Contratação 116 deverá revalidar preço e estado atuais e congelar preço no pedido; definir descontos não cumulativos, resgate e proporcionalidade.
- RLS forçada, proprietário ativo, FKs por tenant, autoria, operação única, transações serializáveis, auditoria. Vínculo opcional de licença usa módulo disponível do Master; não concede acesso.
- UI administrativa; sem vitrine pública, checkout, pagamento, emissão fiscal ou alteração Master/Connect.
- Testes de payload incluídos; validação Node, build, SQL isolado, RLS, auditoria, rollback, concorrência e navegador pendentes até execução.
