# 119 — direitos comerciais e autorização Master (entrega parcial)

## Entrega
- GET /v1/commercial-entitlements: consulta institucional, Master canônico, evidência de pedido/checkout, quantidade e snapshot.
- GET /v1/commercial-entitlements?candidates=1&seller=UUID: candidatos institucionais vinculados à empresa.
- POST /v1/commercial-entitlements: proprietário confirma contrato, item, instituição e módulo. Registro serializável com reuso de license_rights e license_allocations; origem comercial determinística e evento Connect commercial-entitlement.review.v1. Não sobrescreve direitos manuais nem restaura alocações liberadas. Somente ofertas e itens com escopo institution, quantidade 1 por alocação.
- Interface Ofertas: seleção de candidato e confirmação explícita, sem conceder permissões.
- 078: restringe conciliação InfinitePay ao recebível do contrato do pedido, revisão e pagador corretos, recusando ambiguidade. Recebíveis de revisões anteriores exigem conferência. Não conclui contabilização de taxas ou liquidação.
- 079: função invoker para registro atômico com RLS e evento de revisão. Não escreve no Master.

## Validação
Na branch isolada test-anna-business-v09-57-58: migrações 078 e 079 aceitas; EXPLAIN das duas consultas sob anna_business_runtime; operação de usuário fictício sem vínculo retornou zero linhas. Testes de rota, falha fechada, escopo e registro atômico foram adicionados ao npm test. Homologação positiva com fixtures, concorrência real e CI final ainda não comprovadas.

## Bloqueios antes do merge/deploy
O Master atual armazena uma única flag de habilitação por instituição/módulo (PUT /v1/admin/institutions/{id}/modules). Não distingue concessões manuais, comerciais ou múltiplas licenças. É necessária uma integração Master que preserve origens independentes, aceite/rejeite operações de maneira auditável, recalcule direitos e revogue seletivamente sem tocar em outras fontes. O evento de revisão não equivale à transmissão ou concessão. Não chamar PUT diretamente para automatizar revogação. Expiração, suspensão, estorno, aditivos e escopos empresa/unidade/tela/dispositivo ainda precisam de implementação/homologação. 120 Connect/Display ainda não concluído. Não ativar pagamentos reais sem homologação do provedor e conciliação bruto/taxa/líquido.

Produção intacta. PR 257 deve permanecer draft até concluir os critérios do plano diretor e verificar CI. Não reaplicar 071–077. Não publicar a entrega parcial como 119/120 concluídos.
