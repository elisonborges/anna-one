# AnnA Recepção — homologação técnica v0.2.4 (23/12/2026)

## Mudanças
- Painel institucional mais compacto, cabeçalho com identificação Master correta, navegação e formulários adaptados a desktop/tablet/celular.
- Trocar de aluno limpa seleção, motivo e conferência presencial, impedindo a reutilização acidental de declaração de outro atendimento. A emissão bloqueia a troca de aluno/instituição e de área enquanto a resposta está pendente.
- Sair das áreas de emissão/validar limpa código, dados consultados e prova temporária; reentrada exige nova consulta. O código não é armazenado no navegador.
- Comprovante mínimo: somente código, validade e instrução de conferência; impressão isolada, sem histórico ou dados de aluno/responsável. Não equivale à saída confirmada. Histórico e trilha de auditoria mantidos.
- Apresentação pública atualizada com fluxo, seis grupos de recursos, perfis, acesso central, e integrações Flow/Display opcionais; não anuncia aceite institucional concluído.

## Homologação técnica
Os testes de API usam identidades sintéticas, bancos PostgreSQL WASM isolados e simulam Portal, autorização, cadastro, retirada, conferência independente, incidente/cancelamento, revogação e escopo das integrações. Executar `npm ci && npm test` em reception/. Testes de navegador usam endpoints fictícios interceptados e não acessam dados nem credenciais reais: `npm install --no-save --package-lock=false playwright-core @sparticuz/chromium`; executar `node test/browser-stage2.mjs`, `node test/browser-stage3.mjs` e `node test/browser-stage5.mjs`. Este último permite CHROMIUM_PATH para Chromium existente. Confirmar visualização e impressão mínima em 1440, 768, 390, 320px. Nenhuma impressão física realizada no teste.

## Critérios de aceite institucional (pendentes)
1. Escolher organização piloto e verificar acessos efetivos (Master, administração, apoio, recepção e portaria).
2. Usar aluno/responsáveis explicitamente fictícios ou de teste, com termos e autorização; registrar turma, vínculo e revisão.
3. Emitir código e validar na portaria com conferência física; repetir tentativa para confirmar bloqueio; testar validade, revogação, divergência e ocorrência.
4. Exigir conferência adicional, aprovar com outro administrador e confirmar uso único.
5. Testar Flow em unidade liberada e Display em tela empresarial pareada (ativação deliberada pelo Master). Sem envio automático; integração desativada por padrão.
6. Testar impressão real, rede instável e acesso móvel com a equipe. Registrar evidências e aceite da instituição, definir retenção de dados e procedimento institucional de recuperação.
7. Não cadastrar dados reais para homologação técnica, não excluir registros e não liberar integração para instituições sem aprovação.

Sem migração ou alteração de dados de produção. Módulos seguem autônomos.

### Resultado da regressão
6/6 testes automatizados, 132 verificações HTTP (105 núcleo + 27 integração), 10 execuções de navegador (3 revisão/segurança, 3 conferências/ocorrências e 4 cenário completo de emissão/portaria/integrações). Apresentação validada em quatro larguras (1440, 768, 390 e 320 px) com os estilos compartilhados; sem transbordamento horizontal. npm audit --omit=dev: nenhuma vulnerabilidade conhecida. Verificações de produção não alteram dados.
