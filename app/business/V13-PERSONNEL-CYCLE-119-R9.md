# AnnA Business 1.2.0-dev.119-r9 — RH, DP e folha administrativa

- 17 comandos com recibo transacional, idempotência e autorização revalidada para proprietário, RH e folha, inclusive em retentativas após revogação.
- RH: cargos, vínculos e movimentações, com concessão explícita por empresa. DP: jornada declaratória, benefícios/equipamentos, devoluções, férias/afastamentos administrativos e histórico.
- Folha externa agregada: competência, importação JSON sem dados individuais, conferência, aprovação/cancelamento, total conferido no banco, hash canônico e integração atômica ao financeiro (sem pagamento), encaminhamento de pendência sem valores individuais à Central Contábil.
- Novas inserções/alterações críticas exigem transação serializável; transição inválida da folha e integração sem todas as obrigações correspondentes são recusadas.
- Formulários compactos com datas brasileiras, modelo JSON recolhível, mantendo o padrão AnnA One. Não habilita nenhuma empresa, trabalhador ou conta.
- Sem cálculo de salário, tributos ou direitos, holerites, envio oficial, pagamento, dados de saúde ou biometria. Homologação por profissional responsável ainda necessária antes de uso real.
- Migração aditiva 090; testes exclusivamente sintéticos.
