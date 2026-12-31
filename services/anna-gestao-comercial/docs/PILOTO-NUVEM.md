# AnnA Commerce v0.2.49 — piloto de banco central na nuvem

**Somente homologação com escopos sintéticos `lab-*`. Não é implantação comercial ou endpoint público.**

## Evidência em nuvem (31/12/2026)
- Projeto AnnA Commerce, região São Paulo, organização Neon plano Free. Reaproveitada branch não padrão `homologacao-provisionamento`; banco `commerce`. Não foi criado projeto/branch pago nem aplicada a migração em produção.
- Aplicadas `sync/db/001-lab-summary-inbox.sql` e `002-lab-public-key.sql` apenas na branch de homologação. Registro de instalação, recebimentos, projeção e papeis SQL isolados.
- `sync/cloud-fixtures.py` gerou bancos temporários com duas lojas da mesma empresa (4 vendas, R$ 12,50) e uma loja da outra empresa (2 vendas, R$ 10,00). Cada resumo foi assinado em Python; nenhum dado pessoal, registro comercial, credencial Portal ou arquivo de banco foi enviado.
- `sync/cloud-smoke.mjs` executou o mesmo handler de requisição previsto para o receptor HTTPS e conectou ao Neon real através do driver HTTPS. Validou assinaturas Ed25519 cross-language, confirmação assinada, repetição da revisão idêntica, revisão antiga recebida como stale, autenticação/assinatura/substituição de organização recusadas, e role SQL impedida de ler tabelas diretamente ou dashboards. A consulta administrativa confirmou 3 resumos aceitos/1 antigo ignorado, últimas projeções de 2 + 1 unidades sem duplicação.
- Ao concluir, role temporária de transporte recebeu NOLOGIN e as três instalações fictícias ficaram inativas, preservando evidências. Produção conferida: não há schema de sincronização nem a role temporária. A chave de confirmação do ensaio existiu somente em memória.

## Contrato do serviço
`sync/cloud.mjs`: `GET /health` sem dados de lojas; `POST /v1/lab/summary` somente com habilitação explícita, bearer de laboratório, envelope JSON canônico de até 8 KiB, assinatura da instalação ativa, chave pública consultada por função SQL restrita, revisão e digest idempotentes. Confirmação Ed25519 somente após a transação central. Sem CORS aberto, acesso direto ao banco pelos clientes, retorno de detalhes de erro do provedor ou integração com pagamentos/fiscal. Recusa qualquer host de banco diferente da branch de testes e qualquer organização não-laboratorial.

O roteiro real foi executado pelo handler em processo do ambiente de testes e conexão HTTPS com o banco central; **ainda não existe endpoint do Worker publicamente acessível**. `sync/wrangler.example.toml` permanece desabilitado, sem segredo. A etapa de implantação pública de um endpoint piloto requer segredo restrito ao branch, chave de confirmação independente, limitação de tráfego, revisão da exposição e teste externo, e posterior ligação ao acesso Portal/Master; não habilitar lojas reais sem autorização. Não reutilizar o emissor Master ou a role de produção. A operação local do PDV permanece independente mesmo que a nuvem falhe.

## Repetição autorizada do ensaio
Usar novas instalações fictícias e chave de laboratório (não uma chave real), role de ingestão temporária e credencial fornecida em ambiente de execução seguro; `cloud-smoke.mjs` recusa host diferente do branch, login não-laboratorial e fixture não sintética. Nunca guardar credenciais no repo, nos logs ou copiar dados reais. O teste `node --test sync/cloud.test.mjs` cobre o protocolo em PGlite isolado sem depender de qualquer conta. Revisar limites Free antes de repetir ou expor serviço.
