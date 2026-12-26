# AnnA Master e Portal — etapa 07: segurança reforçada
26/12/2026. Escopo: Portal central, dados e concessões existentes preservados. Sem custos novos.

## Correções
- Neon Auth em produção: `revoke_sessions_on_password_reset` ativado pelo controle oficial da plataforma. A recuperação futura encerra sessões Auth da conta cuja senha foi redefinida; não promove e não revoga vínculos. Não é garantia de invalidação instantânea de todos os JWT já emitidos por serviços que validam apenas assinatura e expiração. A sessão e o JWT devem continuar sendo revalidados.
- O link de recuperação válido é removido da barra de endereços no início da definição da senha; o token fica apenas em memória da página. Em caso de recarga/falha, reabrir o link original ou solicitar outro. Informação clara ao usuário sobre encerramento de sessões.
- Migração 004: impede a revogação da última concessão de Master vinculada a uma identidade verificada, não banida e com e-mail correspondente. Nenhuma concessão existente é alterada; concessões adicionais continuam submetidas à guarda 003. Não confundir a proteção de retirada de concessão com alteração/revogação externa da identidade pela plataforma Auth.
- Trava de serialização privada e checagem após a instrução; evita duas revogações concorrentes que isoladamente pareciam seguras. Runtime não recebe privilégios adicionais sobre o controle. Mudança de identidade e remoção em lote também passam pela verificação. A mensagem da tela orienta a verificar a lista atualizada caso a revogação não seja confirmada.

## Evidência e prevenção
- A conferência antes da implementação identificou dois Masters, um verificado. Mantidos ambos. Runtime restrito não possui roles administrativos globais; papel legado de serviço ainda dispõe de privilégios globais. Uma amostra de conexões (inclusive quando o banco está ocioso) não demonstra ausência de dependências.
- Teste isolado PostgreSQL 18: preservação, ACLs, vigência da guarda anterior, revogação normal, bloqueio da última concessão verificada, remoção em lote atômica, sucessão segura e disputas concorrentes em READ COMMITTED/REPEATABLE READ. Os dados são fictícios.
- Não modificar a fonte viva do Worker a partir do fragmento versionado, nem copiar configurações secretas para o Git. Antes de desativar credencial legada: mapear consumidores e ambientes ativos (Workers, Pages, Render, rotinas CI, manutenção, backups), identificar por evidência de conexão/nomes de credenciais sem ler valores, migrar cada consumidor para privilégio mínimo e validar dependências e rollback. Nenhuma rotação, desativação ou remoção automática.

## Autenticação forte
O Neon Managed Better Auth atualmente não oferece MFA/TOTP de aplicações na matriz de plugins suportados. Não simular MFA no frontend nem substituir autenticação central. A verificação de e-mail do convite é distinta de um segundo fator em todo login. Conservar a política de verificação atual para não bloquear a identidade legada; regularizá-la pelo convite/conta oficial. A origem localhost permanece como estava até verificar clientes de desenvolvimento; revisar separadamente origens explícitas.
Referências oficiais: https://neon.com/docs/auth/guides/plugins, https://neon.com/docs/auth/production-checklist, https://neon.com/docs/reference/api/auth/update-neon-auth-email-and-password-config.

## Aceite pendente
Redefinição de senha com conta autorizada e validação da invalidação de sessões reais; regularização da conta Master legada; inventário completo de consumidores da credencial legada; revisão da fonte viva; MFA nativo ou plano de autenticação forte isolado antes de qualquer migração. Nenhuma conta de produção sofreu reset de senha para esta validação.
