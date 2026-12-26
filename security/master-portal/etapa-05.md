# AnnA Master e Portal — etapa 05: segurança e continuidade
26/12/2026 — preservação de permissões existentes e infraestrutura gratuita.

## Diagnóstico confirmado (Neon, somente metadados e contagens)
- A conta de serviço `anna_central_runtime` possui login sem privilégios administrativos globais, 59 relações exatamente compatíveis com a lista de 22/12 e nenhuma operação adicional de escrita detectada nessa lista. Sem leitura de sessões/contas Auth, sem escrita de alocações Business e sem alteração/exclusão da auditoria. Rotinas de feed e decisão comercial autorizadas.
- 9 rotinas definidoras adicionais compatíveis com Auditoria/Recepção implantadas posteriormente; nenhuma com EXECUTE público. A lista de provisão histórica não deve ser reaplicada.
- Continuidade: a janela de restauração configurada no Neon é de 21.600 segundos (6 horas); branch de produção pronta, sem marca de proteção (recurso de planos pagos, não ativado). As branches arquivadas não substituem backup externo atual. Mantida a infraestrutura gratuita.
- O papel legado `anna_master_worker` ainda permite login e possui privilégios globais. Nesta observação havia 3 conexões ociosas com o runtime restrito e nenhuma com o legado; uma fotografia não prova ausência de dependências. Não revogar, apagar ou girar credenciais sem mapear dependências, inclusive backups.
- Existem 2 Masters e 1 identidade Master com e-mail ainda não verificado; nenhum banido ou e-mail divergente. Preservar os acessos existentes; regularização por verificação da conta oficial, nunca redefinição ou revogação automática.
- O handler histórico do aceite Master seleciona o convite pela identidade, mas não testa explicitamente o e-mail verificado na consulta de aceite. O código integral vivo não está no GitHub. A proteção no banco é independente do frontend e evita nova concessão de Master com identidade não verificada, banida ou divergente.

## Implementação
- Migração aditiva `003_master_verified_identity_guard.sql` aplica trigger de verificação na inserção/alteração de identidade Master, com direitos do invocador e search_path fixo. A tentativa rejeitada não concede Master e, na mesma operação transacional, não confirma convite. A repetição de Master existente sem alteração continua idempotente. Não modifica/restaura nenhum registro anterior.
- Teste sintético PostgreSQL 18 cobre e-mail normalizado, verificado, não verificado, banido, divergente, ausente, duplicado, legado preservado, mudança de identidade e CTE atômico. Sem credenciais de produção.
- Ensaio adicional: backup lógico e restauração em banco descartável separado no mesmo PostgreSQL 18; verifica contagens, aceite, ACL e disparador restaurados, e recusa nova concessão não verificada. Não utiliza dados reais, não substitui backup institucional criptografado.
- Guard de publicação permite somente substituições pequenas com digest do plano revisado e resultado exato; marcadores não podem ser removidos. Workflow legado permanece bloqueado. Conferência pública de saúde e negação de acesso a sete rotas centrais sem token.
- Nenhum código do Worker vivo substituído e nenhum segredo incorporado ao Git. A versão e048b9d7 é a última registrada, não uma confirmação nova da versão ativa.

## Pendências de homologação
Aceite real de convite/recovery com conta autorizada; regularização da identidade Master ainda não verificada; inventário das dependências do papel legado e desativação controlada após validação; obtenção privada da fonte integral e comparação de versão/configuração no Cloudflare; teste de restauração do backup institucional com chave independente e meio externo sem transferência de dados reais. A publicação automatizada permanece bloqueada. Não confundir os testes de guarda e leitura com homologação de recuperação ou fonte reproduzível.
