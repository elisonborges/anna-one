# Etapa 3 — ciclo comercial e prevenção de duplicidades

Versão 1.2.0-dev.119-r3. Referência AB-PD-001 rev. 1.2. A produção tinha zero registros nas 14 tabelas comerciais e financeiras verificadas (empresas, parceiros, categorias, itens, tabelas, preços, oportunidades, interações, propostas, itens de proposta, pedidos, contratos, obrigações e auditoria). Não se presumiu existência de uma pessoa jurídica AnnA One.

## Entrega
A auditoria identificou que operações como criação de oportunidade e proposta aceitavam identificador de solicitação sem uma barreira persistente contra repetição. Migração aditiva 084 introduz recibo transacional por tenant, ator e UUID, com hash SHA-256 do conteúdo normalizado e resposta mínima (identificadores, códigos, revisões). RLS forçada; somente os próprios comandos de proprietário/editor no tenant interno ativo. Sem DELETE, sem edição de recibo confirmado, sem SQL dinâmico, sem armazenar o texto ou dados comerciais do payload no recibo.

Onze ações existentes passam pelo recibo: categoria, item e alteração; tabela, preço e encerramento; oportunidade, atualização e interação; proposta e transição. Repetição idêntica devolve o mesmo resultado, conflito de conteúdo retorna 409, falha de regra desfaz a reserva. Operações são serializáveis e mantêm as funções nativas, histórico e políticas anteriores. Aprovação/reprovação e conversão continuam exclusivas do proprietário. As integrações comerciais de checkout, ofertas, contratos e fiscal não foram ativadas ou alteradas.

Datas opcionais inválidas não são convertidas silenciosamente em ausência de data. Vigências/cortes de data do ciclo usam America/Fortaleza. Interface mostra datas DD/MM/AAAA mantendo ISO nos campos e comparações; o script versionado evita cache anterior. No mesmo painel, tentativa de reenvio do mesmo formulário conserva o identificador enquanto não há confirmação, somente em memória (hash, ID). Depois de fechar/recarregar ou perder a sessão, consultar o cadastro antes de repetir manualmente.

## Homologação
Fixture PGlite com migrações reais 001–004 e 010–014 + 084: a repetição da operação antiga duplica oportunidade em transação descartada; novo fluxo impede duplicação. Catálogo, tabela, preço original R$100,50, quantidade 2,500, desconto 10%: bruto R$251,25, desconto R$25,13 e líquido R$226,12. Nova vigência e edição do catálogo preservam snapshot. Proposta passa por envio, aprovação Master/proprietário, emissão registrada, aceite fictício e conversão única em pedido pendente de contrato. Reprovação de editor, revisão antiga, sobreposição de preços, cliente divergente, duplicidade, preço futuro, acesso de consulta e outro tenant são verificações de segurança. Não há emissão de nota, contratação, pagamento, cobrança ou comunicação externa neste teste.

## Continuidade
Homologação real do cadastro da própria empresa exige documentação legítima. Próxima etapa: contratos/licenciamento, condições comerciais e integrações com Master/Connect/Display; homologar sem criar concessões ou contratos reais. Pagamento e fiscal permanecem bloqueados até etapa e autorização específicas.
