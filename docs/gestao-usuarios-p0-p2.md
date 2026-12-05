# Central de Gestão de Usuários AnnA One — P0–P2

## Escopo da primeira entrega
A identidade continua em public.app_users / Neon Auth. A organização (escola, empresa, matriz ou filial) é public.institutions; a autorização real utiliza public.memberships, platform_admins e user_module_permissions. Não se cria nova identidade a partir de uma planilha. Administração de filial requer vínculo administrativo explícito naquela unidade ou Master; não se presume herança de poderes da matriz. Papéis suportados agora: teacher (professor), manager (gestor/coordenação) e technician (técnico), conforme a restrição real do banco; cargos/departamentos livres são metadados da solicitação, não permissões. Novos perfis corporativos e delegação por unidade exigem revisão explícita.

## Implementação
- Rota /v1/admin/organization-users GET (organizações autorizadas; por instituição, vínculos e solicitações pendentes), POST preview/import com JWT central verificado. Scope por instituição e parent ativo; Master ou administrador institucional ativo. Sem enumeração de contas externas. Até 500 registros únicos por lote; confirmação explícita; conflitos de papel ou vínculo inativo impedem o lote. Solicitações repetidas não duplicam. Nenhuma elevação para administrador em importação.
- Migração organization-user-intake.sql: duas tabelas RLS, vínculo entre solicitação e lote na mesma instituição, unicidade de solicitação pendente por organização/e-mail, auditoria inicial do lote e autor. Sem alterar app_users, memberships, permissões ou dados existentes.
- Interface app/gestao-usuarios.html e link no menu autorizado do portal, em branch separada feature/gestao-usuarios-portal-p0-p2; consulta, conferência e importação CSV UTF-8 ou XLSX (primeira planilha, leitura local sem CDN). Formato nome,email,perfil,departamento,cargo; últimos dois opcionais. CSV com ; ou vírgula. Não importar senhas. Limite de 2 MB do arquivo, 500 linhas; fórmulas XLSX rejeitadas.
- O lote prepara solicitações: não envia convite, não cria conta Auth, não vincula usuário de outra organização nem concede acesso. Usuários já vinculados com perfil igual são preservados. Sem contratação de serviço.

## Próximas entregas
P3: convite com token de uso único, validade, aceite pela identidade autenticada e e-mail verificado, integração com fluxo oficial de cadastro, revogação e envio autorizado. P4: gestão de vínculos e unidades; P5: permissões por módulo respeitando direitos institucionais; P6: suspensão e reativação por vínculo; P7: atribuições docentes; P8: auditoria detalhada; P9: homologação.

## Implantação
Não aplicar migração, mesclar branches de produção, publicar Worker ou portal sem autorização explícita. Validar migrations em PostgreSQL descartável, API e interface com sessões simuladas; homologação real após implantação autorizada. Não mesclar branch de Worker completa na main; manter fluxo de deploy existente. Frontend separado. P0–P2 constituem primeira entrega de preparação, sem provisionamento efetivo de usuários.
