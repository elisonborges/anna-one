# AnnA Nexus v0.1.84 — estabilização inicial do acesso

Base: versão 0.1.83 publicada no serviço Render existente. Este incremento não altera organizações, membros, perfis, projetos, tarefas, convites, dados ou configuração de e-mail.

## Entrega
- O servidor exige JWT assinado EdDSA, kid, emissor, UUID de identidade, iat e exp inteiros, prazo máximo de 900 s e audience quando configurada, compatível com o contrato do Worker central. Rejeita cabeçalhos que tentam fornecer chave ou URL de chave e tokens malformados/maiores que 8 KiB.
- Integração administrativa diferencia 401 (sessão expirada), 403 (Master não autorizado), indisponibilidade/limite de requisições (503) e resposta imprevista (502). Origem CORS restrita às duas variantes HTTPS oficiais de annaone.com.br, não subdomínios arbitrários. Não confere permissão pela origem.
- /health identifica a versão implantada e o tipo de verificação liveness (não é teste de banco ou integração).
- Testes automatizados: chaves EdDSA sintéticas, claims e erros de autenticação, mapeamento do serviço Master, e HTTP real em servidor local com credenciais e host de banco inválidos/fictícios. Nenhum acesso a dados reais no teste. npm run check e npm test.
- Sem migração, alteração de licenças, novos recursos pagos ou mudança dos vínculos atuais.

## Pendência crítica para a próxima etapa
O login atual usa a identidade Neon do Portal, porém os formulários de entrada e cadastro ainda são exibidos dentro do Nexus. O módulo usa também vínculos e perfis internos; autorização efetiva individual e institucional do Portal ainda não é revalidada por todas as rotas, e o Master não tem a visão global operacional sem vínculo local. Há uma organização existente sem mapeamento central, com membros ativos e dados históricos; a conciliação precisa distinguir instituição, identidade e perfil, sem inferir vínculo pelo nome ou conceder acessos automaticamente.

Antes de substituir os formulários pelo acesso exclusivo do Portal e exigir a autorização central em todas as operações, confirmar o mapeamento da organização atual com o Master, regularizar contas e concessões existentes, manter convite de projeto separado do cadastro/login, testar revogação, papéis (Master/admin/gestor/colaborador/convidado), dois contextos isolados e preservação da autoria. Validar a integração Master com uma sessão real; os testes sintéticos não comprovam resolução do 401 reportado anteriormente. Não ativar uma regra que bloqueie os usuários atuais sem conciliar suas autorizações.
