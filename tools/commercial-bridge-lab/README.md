# AnnA One — homologação bilateral de conferências (01/01/2027)

Ambiente isolado de desenvolvimento, **não é instalação de produção nem autorização comercial**. Nenhum endpoint HTTP, credencial real, banco remoto ou integração de cobrança é criado. O código deve ser executado apenas com catálogo e chaves gerados para a homologação. Os três geradores existentes são preservados; o teste chama os geradores atuais de Beauty Pro, Food e Auto com registros fictícios (consultas Beauty/Auto simuladas), e a validação de valores do Commerce é reutilizada.

## Sequência testada

1. Catálogo confiável do laboratório identifica a organização, a unidade de origem, a unidade Commerce e a instalação. O arquivo importado não escolhe a rota.
2. Origem, destino e Master assinam o mesmo contrato Ed25519, com impressão digital das chaves, revisão e validade de até 30 minutos. Autorizações anteriores são invalidadas ao substituir ou revogar um vínculo.
3. Origem gera e assina o rascunho. O receptor revalida a autorização dentro de uma transação SQLite, confere valores e bloqueia registros fora do escopo, expirados, adulterados ou repetidos com conteúdo divergente.
4. O destino confirma a conferência com seu próprio recibo assinado. A origem confirma esse recibo com a chave autorizada e arquiva uma confirmação idempotente em outro banco SQLite. Reenvios idênticos retornam o recibo anterior; nova revisão do mesmo atendimento não cria outra conferência automaticamente.
5. O histórico é preservado mesmo após reiniciar. O banco da ponte contém somente vínculos, conferências e auditoria; o banco de origem contém apenas confirmações. Nenhum saldo, estoque, recebimento, venda, nota fiscal ou conta de cliente é gravado. Todos os resultados têm `canPost:false`.

## Executar

Node.js 24 (SQLite embutido), sem instalar dependências:

```sh
node --test tools/commercial-bridge-lab/bridge.test.mjs
```

Os testes usam UUIDs/pares de chaves novos, banco temporário e relógio controlado; removem somente o diretório temporário criado por eles. Não reutilizar as chaves de teste nem copiar os bancos para ambiente comercial.

## Limite da etapa

Esta é uma homologação técnica de transporte e persistência, executada offline; não é uma troca de dados entre Workers reais nem um vínculo registrado no Portal. As interfaces de produção, autorização central, integração com licença e PDV real, rotação de chaves e catálogo obtido de serviços autenticados requerem fase própria com infraestrutura e autorização específicas. O catálogo passado ao construtor e contrato passado a `acknowledge` devem vir do controle confiável local, não de um pacote recebido. Nunca expor o construtor, aprovação ou confirmação como endpoint que aceite chaves de terceiros. Antes de um piloto externo, homologar com instalações reais autorizadas, controle de revogação online, política de retenção, dispositivos, emissão fiscal e pagamentos. 
