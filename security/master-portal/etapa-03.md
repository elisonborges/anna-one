# Master e Portal — etapa 03: identidade central e ciclo de convites
Data: 26/12/2026. Piloto e arquitetura existentes preservados.

## Diagnóstico e entrega
- O caminho legado de ativação apresentava referência a ambiente de homologação, identificação fixa e reutilização de token na URL. Mantido o endereço, mas desativado o formulário legado: recuperação e acesso somente pelo Portal oficial.
- Convites institucional, Master e profissional: identidade autenticada com e-mail verificado, conferência atual do convite e confirmação expressa antes de aceitar. Conta diferente não é desconectada automaticamente. Resultado incerto não gera nova tentativa automática.
- Recuperação: retorno neutro, validação do token, controle de repetição, senha não persistida e retorno ao login oficial.
- Gestão de usuários: nova validação de duplicidades de e-mail por instituição/lote, consistência da prévia com os perfis solicitados e links profissionais oficiais; nenhuma importação sem confirmação. A mesma pessoa pode ter vínculos em instituições distintas.
- Mantido o fluxo existente de permissões, vínculos, históricos, login central e integração com Neon.

## Proteção de dados
Consulta agregada antes da implantação: 5 usuários no cadastro central, 5 identidades Auth, 3 vínculos ativos, 2 Masters, 2 convites de administração institucional, 1 convite Master e 1 permissão individual. Não foram encontrados grupos de e-mails ou vínculos duplicados. Nenhuma migração, exclusão, convite real, alteração de credencial ou concessão de acesso nesta etapa.

## Validação e limites
Testes unitários de política e cenários de navegador com identidades fictícias; regressões de gestão de usuários, convites e vínculos. A publicação altera somente o Portal estático. Não substitui as verificações de autorização no servidor: conferir fonte integral do Worker central, especialmente verificação de e-mail no aceite Master, antes da próxima alteração em produção. O bloqueio de publicação do Worker compartilhado permanece em vigor. Homologação real de entrega de e-mail, aceite e recuperação com conta autorizada permanece pendente.

Próxima etapa: governança de contratos comerciais, concessões específicas por módulo e integrações Master, preservando as autorizações e histórico existentes.
