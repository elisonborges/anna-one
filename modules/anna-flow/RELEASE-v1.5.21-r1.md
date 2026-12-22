# AnnA Flow v1.5.21-r1 — complemento de centrais e recepção

Entrega incremental anterior à v1.5.22 (Plano Diretor v2.0). Preserva as filas e senhas existentes. Nenhum guichê, compartilhamento, aceite obrigatório ou coleta de identificação é habilitado automaticamente.

## Centrais
- Master cadastra guichês físicos com nome e localização e vincula destinos locais de órgãos participantes, com serviços específicos e janela temporal opcional. Os operadores continuam usando sua unidade e seu destino autorizados.
- Um único atendimento pode ocupar cada guichê físico. O banco registra e libera ocupação na mesma transação das mudanças na fila; uma segunda chamada é recusada. Fim, ausência ou transferência liberam a ocupação. Finalização continua possível após o fim da janela temporária.
- Inativação exige revogar vínculos; alteração/revogação do destino ocupado é bloqueada; desvinculação da unidade exige revogar compartilhamentos. Configuração e alterações auditadas.
- Rotas podem exigir aceite administrativo explícito (desligado por padrão). Recebimentos pendentes são consultados na própria unidade; aceite conserva fila, senha, prioridade e jornada. A devolução pré-aceite exige rota reversa autorizada da central de origem e justificativa administrativa; preserva a mesma jornada e registra eventos de transferência e auditoria. Após aceite/chamada, retorno permanece disponível pelo encaminhamento normal.
- Limitação: ainda não inclui escalas recorrentes por dia da semana ou permissões extras de operadores por guichê; usa os vínculos de unidade e terminal existentes. Não habilitar compartilhamento real sem homologação operacional entre instituições.

## Recepção
- Administrador pode escolher consulta por emissor/admin, somente admin ou todos os funcionários autorizados da unidade; registros anteriores preservam a configuração de acesso anterior.
- Prazo opcional de consulta (1–3650 dias a partir da emissão). A expiração bloqueia a consulta, **não exclui os dados**. Expurgo, retenção legal e aprovação institucional permanecem pendentes; não ativar coleta real antes disso.
- Nenhuma identificação entra em painel, impressão ou histórico público.

## Implantação
1. Aplicar `migration-v1.5.21a.sql` de forma transacional primeiro em branch isolada. Verificar os testes de banco em `tests/shared-desks-db.sql` lá; os registros fictícios são revertidos.
2. Testar `npm test` e sintaxe dos arquivos alterados.
3. Aplicar migração aditiva ao banco de homologação existente; publicar nesta mesma branch do Render. Validar status /health e endpoints protegidos.
4. Antes de uso real, homologar com contas Master e atendentes de duas instituições fictícias: criar guichê, vincular dois destinos e serviços, chamar simultaneamente, concluir e chamar no outro destino, testar expiração, aceite e retorno. Testar recepção e política de acesso.
5. Reversão do código requer primeiro revogar os novos vínculos e conciliar encaminhamentos pendentes com aceite obrigatório; não apagar registros. A migração permanece aditiva.
