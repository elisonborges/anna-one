# Laboratório de identidade Commerce–Guia (v1)
**Não é uma integração ativa, licença, instalador, nem atestado de hardware.**
Não integra o executável/PWA do PDV, não usa o registro, emissor, sincronização ou banco de produção, não abre portas, não publica anúncios e não movimenta dados comerciais. O laboratório exige habilitação explícita e identificadores `lab-*`; todos os testes usam chaves efêmeras e SQLite descartável.

## Como executar
Python 3.11/3.12, Node 24 e dependency exclusiva deste laboratório:
```
python -m pip install -r requirements.txt
python -m unittest -v
```
O teste `test_cli_actual_file_exchange` chama a CLI em outro processo; nela só entram arquivos de desafio, licença fictícia assinada, chave local temporária e chaves públicas de verificação. A CLI exige consentimento explícito, não sobrescreve a prova anterior e não faz chamada de rede. A chave privada bruta só é aceitável na fixture descartável; **não utilizar a CLI com credenciais ou instalações reais**.

## Fluxo verificado
1. Registro fictício de organização, loja, instalação, concessão e anúncio. Inscrição da chave pública exclusiva, impressão digital SHA-256 confirmada por duas partes simuladas; histórico de chaves aposentadas impede reuso.
2. Desafio JWS EdDSA com audiência e finalidade próprias, UUIDv4, nonce de 32 bytes, escopo/revisões e hash do perfil conferido. Validade máxima 30 minutos, limitada à concessão e ao anúncio.
3. Verificação local offline da autoridade, concessão fictícia assinada por autoridade distinta, escopo, chave e consentimento. Prova Ed25519 sobre domínio prefixado e bytes exatos do desafio; JSON limitado a 8 KiB, campos exatos, duplicidade e Base64URL não canônica rejeitadas.
4. Registro SQLite confirma atomicamente chave, escopo, revisão, consentimento, concessão, anúncio, assinatura e nonce. Repetição idêntica retorna recibo original *enquanto vigente*; revogação, nova chave, nova revisão ou expiração bloqueiam a repetição. Duas confirmações concorrentes resultam em um vínculo.
5. Projeção mínima assinada: identificador opaco, anúncio, alias público fictício, situação de piloto, datas e revisão. A consulta exige perfil/revisão atuais; falha de consulta retorna sem selo. Revogação concorrente nunca deixa vínculo ativo; uma nova confirmação substitui a anterior. Eventos imutáveis no laboratório.

## Limites e próximos passos
- Os papéis Master e proprietário são **parâmetros simulados** do laboratório, não autenticação. A licença fictícia tem tipo/audiência distintos do produto. Nenhum segredo real.
- O hash do perfil usa JSON UTF-8 ordenado em fixture plana; para integração real, definir esquema e canonicalização formal entre linguagens. A assinatura já opera nos bytes exatos do JWS, com interoperabilidade Python/Node comprovada inclusive texto acentuado.
- Preparar migração central aditiva, funções SQL com privilégio mínimo, API privada desligada por padrão, autenticação real Portal/Master, auditoria, controle de consentimento e consulta ao Guia. Não simular atomicidade entre bancos distintos.
- Homologar Windows físico x86/x64 (ACL/DPAPI, ausência da chave no backup comum), inscrição/rotação após troca ou restauração de servidor, LAN com dois ou mais PDVs e queda de internet. Confirmar identidade em canal independente e não confundir prova de chave com prova física do hardware. Não habilitar emissor/licenças nem sincronização real antes da autorização pertinente.
