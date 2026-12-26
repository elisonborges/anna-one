# AnnA Master e Portal — etapa 09: backup e recuperação
26/12/2026. Infraestrutura gratuita preservada.

- Nova área Master **Backup e recuperação**, com guia e utilitário local. Não recebe credenciais, chaves privadas, dados de backup ou autorização de restauração em produção.
- Utilitário PostgreSQL + age: arquivo lógico custom em fluxo criptografado para dois destinatários independentes, hash/manifesto, verificação integral, nova cópia para substituição de chave, restauração transacional em banco local vazio com nome reservado e confirmação. Não apaga nem sobrescreve arquivos anteriores ou bancos já existentes.
- Segurança: chave e senha ficam no computador de custódia; nenhuma cópia em claro é escrita. Rejeita identidade errada, repetição de chave, alteração do hash, falha de autenticação e destino não confirmado. A chave sobrevivente permite reencriptar o pacote sem usar o banco.
- Ensaio CI com dados sintéticos em dois serviços PostgreSQL 18 separados; restauração de dois bancos descartáveis, preservação de usuários/permissões, ACL, aceite e três triggers de segurança. Todos os arquivos e chaves de ensaio são temporários. Não exporta dados de produção.
- Neon central: janela de restauração de 21.600 segundos (6h), produção pronta, sem proteção de branch, 10 branches existentes; sem criar/remover branch, sem alteração de projeto/plano. O backup lógico não substitui configuração gerenciada de Auth, roles globais, armazenamento externo, fonte viva/segredos Cloudflare e Render.
- O teste manual real em HD externo/computador institucional ainda depende da presença dos responsáveis, criação/custódia das chaves independentes e acesso autorizado ao banco. Nenhuma promessa de recuperação de produção até homologar. Consulte continuity/README.md.
