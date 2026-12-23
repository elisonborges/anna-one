# Segurança do Worker central — fase de privilégios mínimos
Data: 22/12/2026. Código efetivamente implantado: `daa7f5c7b7ad4127eb3d0aa8d9aa8002be8941c2` (não substituir pela cópia parcial em main).
 
## Problema
O login legado `anna_master_worker` integra o grupo Neon de administração; tem CREATEROLE, CREATEDB, BYPASSRLS e leitura/escrita globais, inclusive Classroom, Business e tabelas de autenticação. Revogar por tabela não elimina essa herança.

## Nova conta de serviço
- `anna_central_runtime`: inicialmente NOLOGIN, sem superuser, CREATEROLE, CREATEDB, BYPASSRLS ou grupos globais. A etapa de login usa senha aleatória e não é registrada no Git.
- Lista explícita derivada do código implantado, funções, gatilhos e catálogo: 59 relações, 32 funções/rotinas, duas sequências. Sem acesso a tabelas do Classroom, credenciais, sessões ou registros financeiros. A integração das telas usa exclusivamente o feed seguro.
- Políticas em tabelas RLS são específicas ao papel de serviço e aos comandos requeridos. Elas não mudam as regras de usuários, nem substituem as verificações de escopo institucional já executadas pelo Worker. O papel é uma identidade de backend, não um perfil de usuário. A segregação por linha dentro da Agenda central permanece no código autorizado; isolamento por tabela/módulo é imposto pelo banco.
- A operação comercial já validava ator Master, alocação, instituição, ação, idempotência e outbox; passa a ser uma rotina com direitos de definidor e search_path fixo, concedida somente ao novo runtime. Não conceder escrita genérica nas tabelas Business. As tabelas de histórico e auditoria permanecem sem UPDATE/DELETE/TRUNCATE.
- A provisão foi aplicada em uma transação, sem alterações de conteúdo. `002_verify.sql` verifica as permissões efetivas. Não reexecutar 001 sobre banco provisionado. Nunca gravar o segredo no Git.

## Validação e implantação
1. Reproduzir a suíte de Agenda e Display no PostgreSQL descartável com `SET ROLE` para cada consulta do backend; dados sintéticos e integrações externas simuladas. Inclui teste comercial com corpos SQL coletados do catálogo, sem dados operacionais.
2. Testar a conta diretamente via Neon; exigir erro 42501 na leitura de Classroom, sessões e licenciamento comercial. Confirmar 4 instituições, acesso à autorização e feed vazio para IDs inexistentes. Testar a versão implantada do handler localmente contra o banco, apenas GET, com JWKS de teste local; nunca enviar credenciais de teste a produção.
3. Criar versão Cloudflare com o novo segredo DATABASE_URL, sem modificar AGENDA_DATABASE_URL, demais variáveis, cron, domínio ou código. Verificar /health/db na prévia e rotas protegidas (401). Implantar e conferir a sessão verdadeira do Portal/Agenda. A versão anterior permanece disponível para retorno até terminar a homologação.
4. Antes de aposentar a conta antiga, confirmar que não é usada por outros módulos, inclusive rotinas de backup. Analisar perfis Neon e telemetria; proceder com desativação de login apenas após validar as dependências. Não apagar usuários, tabelas, históricos ou credenciais de outros serviços. Se a conta antiga for gerenciada pelo provedor e não puder ser desativada por SQL, documentar a restrição e utilizar a operação oficial de rotação quando autorizada.

## Testes
`run-fixtures.sh` executa o código fixado em banco descartável, com o adaptador de menor privilégio. As fixtures não reproduzem todo o esquema e por isso ignoram objetos inexistentes apenas localmente; a migração real falha se faltar objeto. Não utilizar a URL de produção para a suíte. 
Na preparação: suite original 46/46; prova comercial de negação, aprovação, revogação, idempotência e outbox aprovada. Na conta real: 37 respostas GET 200, 3 validações esperadas 400, zero 5xx, três negações diretas 42501; nenhuma escrita de teste no banco de produção.
