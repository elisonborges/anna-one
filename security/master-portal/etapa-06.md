# AnnA Master e Portal — etapa 06
26/12/2026 · homologação operacional técnica (dados fictícios, piloto AnnA One).
 
## Diagnóstico e correções
A simulação de troca de conta revelou que Master reutilizava JWT válido cacheado, gestão de usuários e auditoria armazenavam o token inicial, e a gestão individual poderia reutilizar a decisão Master de uma sessão anterior. A validade de um JWT não comprova que é a mesma conta atualmente selecionada no navegador.
- Nova guarda de continuidade: token com subject e vigência, identidade SDK/exata quando disponível, releitura da credencial por operação, sem cache entre operações; chamadas concorrentes compartilham somente leitura em andamento. Logout em outra aba, retorno de página e troca de sessão invalidam a área. Não é verificação criptográfica nem autorização; estas continuam no Worker/Neon.
- Administração Master, gestão individual, usuários e auditoria institucional reutilizam a guarda; troca de conta bloqueia operação e oculta informações. Concessão individual previamente Master revalida perfil antes de escrever; exportação e impressão do relatório e cópia de link confidencial exigem nova conferência.
- Nenhuma rota, credencial, perfil ou dado real foi alterado. O trigger Neon da etapa 5 continua ativo. Login continua centralizado no Portal.
 
## Jornada automatizada
Navegador real, APIs interceptadas sinteticamente: login → Hub → Master → concessão de módulo para uma organização → permissão individual do professor → consulta em segunda organização isolada → Hub do professor → negação do Master → administrador institucional → prévia de importação → troca de sessão antes da gravação → auditoria e bloqueio de exportação antiga → revogação de privilégio Master durante consulta → revogação individual → bloqueio de ação da tela Master após troca de conta → Hub sem módulo revogado → saída.
Apenas três escritas simuladas (concessão manual, concessão individual, revogação individual), nenhuma chamada de produção com credencial fictícia. Dois tamanhos de tela adicionais e regressões anteriores do Hub/matriz/identidade/gestão/auditoria/governança.
Os testes SQL históricos isolados e a proteção da etapa 5 são evidência separada; a simulação não comprova comportamento individual de todos os endpoints vivos. Conferência pública GET sem autenticação verifica sete rotas protegidas e saúde do banco.
 
## Estado preservado pré-publicação
4 instituições, 31 códigos, 10 concessões manuais, zero comerciais, 1 permissão individual, 5 usuários centrais, 5 identidades Auth, 3 vínculos ativos e 2 Masters; convites existentes preservados. Nenhuma migração ou habilitação de terceiros.
 
## Pendências reais
Homologação dos perfis com contas autorizadas, entrega e aceite reais de convite/recuperação, regularização do e-mail de um Master existente, teste de restauração do backup institucional com chave independente e HD/computador institucional, credencial legada e reconciliação da fonte integral viva do Worker. A proteção de publicação central permanece bloqueada. Verificação do módulo completo não equivale a aceite institucional.
