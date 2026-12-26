# AnnA One – backup criptografado e recuperação institucional
Versão 1.0 · 26/12/2026 · Portal e Master

O utilitário local **backup.py** cria cópia lógica PostgreSQL encriptada com age para dois responsáveis independentes. Usa ferramentas oficiais, sem serviço adicional pago e sem armazenar senha, chave privada ou backup no Portal, GitHub ou CI. O ambiente real e o teste institucional não são executados automaticamente.

## 1. Preparar o computador institucional
- Instalar Python 3, cliente PostgreSQL **18** (pg_dump, pg_restore e psql) e **age** (age e age-keygen) pelo fornecedor oficial. No Windows, age pode ser instalado por **winget install --id FiloSottile.age**. Usar versão que suporte as chaves selecionadas; usar a mesma versão ou superior para restauração.
- Criar duas pastas privadas, em custódias distintas, uma para o Master e outra para o administrador autorizado. Preferir armazenamento protegido/encriptado e permissões do sistema operacional restritas; não guardar as duas chaves privadas junto à mídia com os arquivos de backup. Nunca enviar as chaves por mensagem.
- Preparar uma pasta de destino já existente no HD externo/computador institucional. Manter cópias redundantes e offline, conforme a política institucional.

### Gerar uma chave independente por responsável
Cada responsável gera a sua própria chave em seu dispositivo protegido; nenhuma chave privada precisa ser entregue ao outro. Exemplo PowerShell (adaptar o caminho):

~~~powershell
age-keygen -o 'C:\CustodiaMaster\master.key'
age-keygen -y 'C:\CustodiaMaster\master.key' | Set-Content -Encoding ascii 'C:\CustodiaMaster\master.pub'
~~~

O administrador repete com seus próprios nomes e caminho protegido. Compartilhar **somente** master.pub e admin.pub com o operador que executará o backup. A impressão digital SHA-256 de cada chave pública identifica o destinatário; confira a origem dos arquivos públicos entre os responsáveis. Nunca substituir uma chave privada existente automaticamente.

## 2. Criar backup
Obter da administração autorizada do Neon o host **direto**, o nome do banco e a identidade de conexão que possua permissão suficiente para exportação lógica integral. Não utilizar uma credencial de aplicação restrita como se fosse operador de backup. Configure a senha em arquivo pgpass com acesso restrito (no Windows, arquivo PGPASSFILE escolhido pelo operador); não coloque senha em linha de comando, script, Git, logs ou chat. A origem remota requer TLS; preferir verify-full quando a cadeia de certificados estiver configurada.

Exemplo PowerShell (campos de conexão ilustrativos, **sem credenciais reais**):

~~~powershell
$env:PGHOST = 'HOST_DIRETO_DO_NEON'
$env:PGPORT = '5432'
$env:PGUSER = 'USUARIO_AUTORIZADO_DE_BACKUP'
$env:PGSSLMODE = 'verify-full'
$env:PGPASSFILE = 'C:\CustodiaOperador\pgpass.conf'
python backup.py backup --database neondb --destination 'E:\AnnA-Backups' --master-public 'C:\Publicas\master.pub' --admin-public 'C:\Publicas\admin.pub'
~~~

O arquivo pgpass usa o formato host:porta:banco:usuario:senha (permanece somente no computador). O utilitário usa pg_dump em transação somente leitura e envia o conteúdo diretamente ao age; não cria dump em texto claro. O pacote resultante contém exclusivamente:

- database.dump.age – conteúdo criptografado, protegido pelas duas chaves públicas;
- manifest.json – tamanho, SHA-256, formato, horário UTC e impressões digitais das chaves públicas.

Cada execução gera pasta exclusiva, nunca sobrescreve a anterior. O manifesto é um registro de integridade, não assinatura de autoria. Use somente cópias de origem comprovada e sob custódia institucional. Se a operação falhar, não declare backup concluído.

## 3. Verificar separadamente
Cada responsável executa com a sua própria chave. Não precisa juntar as duas chaves privadas:

~~~powershell
python backup.py verify --bundle 'E:\AnnA-Backups\PASTA_GERADA' --identity 'C:\CustodiaMaster\master.key' --custodian master
~~~

Repita com a chave e custodian admin. O teste verifica tamanho, hash, correspondência da chave pública e autenticação criptográfica do arquivo integral, sem revelar o conteúdo. Registrar data/resultado em controle institucional. Hash sozinho não prova que um backup restaura.

## 4. Recuperar em ambiente isolado (ensaio)
Use PostgreSQL 18 local dedicado, separado da produção, sem túnel/redirecionamento para serviço remoto, com os serviços externos desconectados. Prepare previamente funções/roles sem credenciais de produção e extensões necessárias para o esquema, conforme inventário. Crie manualmente **um banco vazio** com template0, identificador anna_restore_..., em instância local descartável. O utilitário não cria, limpa, apaga nem substitui bancos; rejeita nome de produção, confirmação divergente e destino não vazio. Remove variáveis libpq herdadas e força conexão local 127.0.0.1 (uma porta encaminhada remotamente não é permitida pelo procedimento).

~~~powershell
python backup.py restore --bundle 'E:\AnnA-Backups\PASTA_GERADA' --identity 'C:\CustodiaMaster\master.key' --custodian master --database anna_restore_master --confirm-database anna_restore_master --local-user OPERADOR_LOCAL --local-passfile 'C:\CustodiaOperador\pgpass-local.conf' --port 5432
~~~

A restauração é transacional e falha ao primeiro erro; preserva declarações de propriedade e ACL (não suprime permissões). Se roles/extensões do arquivo não estiverem preparadas, a restauração deve falhar, e não simular sucesso. Ela não implementa por si só toda a recuperação da infraestrutura. Valide quantidade de registros, chaves estrangeiras, triggers, permissões/RLS, consistência de usuários e concessões, serviços desconectados e conteúdo amostral controlado. Não acione e-mails, pagamentos ou integrações a partir do ensaio.

**Atenção:** pg_dump cobre os objetos e dados logicamente acessíveis naquele banco; não exporta automaticamente roles globais, segredos Cloudflare/Render, configuração gerenciada de Neon Auth, Storage externo, DNS ou estado de outros bancos/projetos. Essas dependências exigem inventário/backup separado e recuperação autorizada. Dados de autenticação podem ser sensíveis e devem permanecer criptografados. Não use um banco restaurado de ensaio para autenticação real. Este script nunca restaura direto no Neon.

## 5. Substituir uma chave perdida
A chave sobrevivente permanece utilizável. Gere uma nova chave privada e pública para quem perdeu a chave, mantendo a antiga cópia intacta. Crie uma **nova** cópia, sem consultar o banco nem escrever conteúdo em aberto.

~~~powershell
python backup.py rewrap --bundle 'E:\AnnA-Backups\PASTA_ANTERIOR' --identity 'C:\CustodiaMaster\master.key' --custodian master --destination 'E:\AnnA-Backups' --master-public 'C:\Publicas\master.pub' --admin-public 'C:\Publicas\admin-nova.pub'
~~~

Verifique a cópia nova com as duas chaves, ensaie recuperação separadamente e registre sua custódia. O inverso é idêntico se o administrador possuir a chave sobrevivente. Cópias anteriores não têm seus destinatários alterados retroativamente; uma chave comprometida continua capaz de abrir cópias antigas a que tenha acesso. Não eliminar cópias anteriores sem cumprir retenção e validação institucional. **Se ambas as chaves forem perdidas, não há como recuperar o conteúdo criptografado.**

## 6. Frequência e recuperação real
Recomendação: backup externo antes de alterações estruturais e em rotina definida pela instituição (por exemplo, diariamente em período operacional); revisão de chaves e teste de restauração periódico. O tempo de recuperação e perda máxima tolerável dependem da frequência e de ensaios reais. O plano gratuito do Neon tem janela de recuperação curta: na conferência de 26/12/2026 o projeto central registrava 6 horas. Isso não substitui cópia externa.

A recuperação de produção requer decisão explícita, inventário de dependências e plano de reversão; não é uma opção do utilitário. Confirmar disponibilidade dos responsáveis, mídia, credenciais, versão, integridade, roles, autenticação, URLs, serviços e resultados de teste antes de qualquer mudança na produção. Dados reais não foram extraídos nesta etapa.

Referências oficiais: [age](https://github.com/FiloSottile/age), [pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html), [pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html).
