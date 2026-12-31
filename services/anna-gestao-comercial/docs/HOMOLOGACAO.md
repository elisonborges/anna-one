# Checklist de homologação AnnA Commerce

**Candidato v0.2.45 (não liberado para operação comercial).**

| Área | Evidência técnica esperada | Aceitação real |
|---|---|---|
| Vendas, estoque, compras | Testes de domínio, transações idempotentes e navegação | Validar produtos e volumes de cada loja |
| Caixa | Fundo zero/valor, sangrias, suprimentos, leituras, fechamento/diferença | Contagem e auditoria de caixa real |
| Fiado | Saldo anterior, quitação, estorno e extrato protegido | Identificação/consentimento e consulta remota segregada |
| Contingência | Catálogo e rascunho offline, perda de resposta, recuperação selada | Teste rede, queda de energia, cópia externa e recuperação |
| Papéis e escopo | Operador/admin, validação de concessões, bloqueios | Autorização Master, emissor e loja real ainda bloqueados |
| Pagamento | Laboratório sem transações reais, idempotência/consulta/estorno | Adquirente e equipamentos; módulos TEF/POS reais pendentes |
| Fiscal | Cadastro opcional, filtros e trava de emissão | Contador/SEFAZ, credenciais e autorização específica |
| Verticais | Perfil por segmento e contratos de rascunho | Auto/Food/Beauty continuam independentes; integrações reais pendentes |
| Windows | ZIP oficial e instalador candidato x86/x64, CI, usuário não privilegiado | Testar Windows físico, impressão, balança, leitor e rede |
| Manual | Procedimento do piloto e fluxogramas | Treinar usuários e documentar aceite institucional |

## Critérios de encerramento técnico

1. Todo CI do commit candidato verde; não aceitar publicação com testes obrigatórios omitidos.
2. Prévia online sem chamadas a banco real, provedor de pagamento ou emissão fiscal; arquivos públicos igualam o commit.
3. Instalador candidato verificável por hash SHA-256; pacote sem banco ou credenciais embutidas.
4. Instalação/desinstalação automatizadas preservam arquivos adicionais e dados externos.
5. Teste completo fictício de compra, venda, fiado, quitação parcial, estorno, fechamento e recuperação aprova balanço e estoque.
6. Manual e limitações disponíveis. Nenhum rótulo de produção ou aceitação física sem prova.

## Pendências impeditivas de produção

- Autorizar o emissor de concessões e a instalação gerenciada específica; nenhuma chave privada criada sem autorização.
- Contratos, credenciais e homologação real de pagamento, fiscal e integração com equipamentos.
- Consulta particular remota dinâmica: identificação, consentimento, segregação, sincronização e revogação.
- Testes de hardware, rede e máquinas de baixo desempenho; backup/recuperação em mídia externa.
- Assinatura e distribuição institucional do instalador, conforme exigência da implantação; aprovação comercial e contábil/fiscal.
- Aceite de operador, administrador e responsável institucional em piloto controlado, sem apagar informações existentes.

A aprovação de CI não certifica operação comercial, segurança jurídica/fiscal ou homologação do equipamento.
