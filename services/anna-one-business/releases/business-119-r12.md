# AnnA Business 1.2.0-dev.119-r12 — etapa 12
- Portal externo e Central Contábil existentes: nove comandos com recibos por ator, tenant e escopo, autorização revalidada, retorno seguro em repetição e histórico preservado.
- Cópia GED individual e limite total reforçados no banco; atualização de solicitação respeita transições. Revalidação de concessão e hash antes do download; ZIP mantém manifesto e identificadores originais.
- Rótulos mínimos da empresa e contraparte para a identidade com concessão vigente; sem abrir o cadastro. Layout compacto, datas DD/MM/AAAA e competência MM/AAAA, sem alteração de dados.
- Teste SQL isolado com cliente, contador, identidade sem concessão válida, duas concessões, expiração e revogação. Teste de navegador simula identidade e API, percorre PDF, ZIP, solicitação e cinco resoluções sem acesso a produção. Aceite com contas reais depende do piloto.
- Revogação restringe novos downloads. Cópias anteriormente baixadas não podem ser recolhidas. Não há emissão fiscal, integração bancária, liberação real ou envio automático.
