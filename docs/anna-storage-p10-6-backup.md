# AnnA Storage — P10.6 Backup, arquivo histórico e recuperação

## Entrega inicial de segurança
Ferramentas em tools/anna-storage: backup.py e agenda-year-export.sql. Executar por operador autorizado em máquina administrativa protegida. Não criar bucket, job recorrente, credencial ou backup de produção automaticamente.
- backup: pg_dump integral do banco selecionado, formato custom com compressão; cifra AES-256-GCM, nonce aleatório por pacote, manifesto autenticado com SHA-256 e tamanho do dump. Chave de 32 bytes gerada localmente. Nenhuma credencial em argumento de linha de comando ou commit.
- verify: autentica o pacote e confere digest e tamanho antes de disponibilizar conteúdo.
- restore-local: somente 127.0.0.1, banco vazio anna_restore_*, sem opções de redirecionamento, transação única, sem --clean e sem sobrescrever banco ativo. Restaura esquema/dados do dump com proprietário local, sem ACL/ownership originais; autenticação gerenciada e serviços externos não são restaurados como serviços.
- archive-year: consulta consistente REPEATABLE READ READ ONLY de uma instituição/ano (2027–2100); exporta JSONL comprimido e criptografado. Inclui atribuições, agendas/versões, Diário/versões, calendário/horários/históricos, currículo, fechamentos, exportações e recibos, roteiros, notificações relacionadas, impressão/entregas e comunicações/distribuição do recorte. IDs originais preservados. Snapshot indica se ano já passou e se todas as atribuições têm fechamento correspondente ao calendário. Ano aberto pode ser copiado para segurança, mas não é arquivo definitivo. A marcação nunca autoriza apagar dados.
- extract-year: recupera o JSONL em arquivo local novo, apenas após autenticação e verificação. É um pacote consultável por ferramenta técnica, ainda não integrado à busca da Agenda; não é importação automática no banco ativo. Os IDs de usuários são referências; o dump integral preserva tabelas de identidade existentes no banco.
- Nenhum binário R2 é incluído por pg_dump. Quando o R2 for ativado, exigir backup dos objetos privados em destino independente, com inventário UUID/chave/hash/tamanho, conferência do SHA-256 de cada conteúdo e teste de restauração. Catálogo não é substituto do arquivo. Não considerar o pacote atual backup de todo o ecossistema.

## Operação
Pré-requisitos: Python 3.10+, cryptography, psql, pg_dump, pg_restore compatíveis com o servidor (Neon atual PostgreSQL 18: pg_dump 18 ou compatível mais recente; restauração testar na versão alvo). Usar conexão direta protegida, com TLS, conta autorizada; variáveis ANNA_BACKUP_DATABASE_URL e ANNA_RESTORE_DATABASE_URL fora do Git. Nunca inserir credenciais em log ou chat. Usar disco local criptografado, diretório de acesso restrito e espaço livre suficiente para dump e arquivos temporários. Temporários são removidos no encerramento normal, não há garantia de apagamento físico seguro; falhas de energia exigem inspeção. Em Windows, proteger chave por ACL do usuário e BitLocker; em POSIX exigir modo 0600.
Comandos ilustrativos (após configurar variáveis de ambiente localmente):
    python tools/anna-storage/backup.py keygen --key /caminho-seguro/chave.bin
    python tools/anna-storage/backup.py backup --key /caminho-seguro/chave.bin --output backup-AAAA-MM-DD.anna
    python tools/anna-storage/backup.py verify --key /caminho-seguro/chave.bin --input backup-AAAA-MM-DD.anna
    python tools/anna-storage/backup.py archive-year --key /caminho-seguro/chave.bin --institution UUID_DA_INSTITUICAO --year 2027 --output agenda-2027.anna
    python tools/anna-storage/backup.py extract-year --key /caminho-seguro/chave.bin --input agenda-2027.anna --output agenda-2027.jsonl
    python tools/anna-storage/backup.py restore-local --key /caminho-seguro/chave.bin --input backup-AAAA-MM-DD.anna
Nunca sobrescrever arquivo; para repetir, usar novo nome. Guardar chave e cópia de recuperação separadas dos pacotes, com acesso autorizado. Perda da chave implica perda de acesso aos backups. Não usar GitHub Pages ou repositório como backup de dados privados.

## Política proposta (ainda não aprovada para execução)
- Princípio 3-2-1: três cópias, dois meios, uma independente da infraestrutura principal. Cópia fora do banco/conta primária, criptografada, com acesso separado e verificação. Pode usar computador/HD institucional existente; aquisição ou nuvem adicional depende de autorização.
- Backup diário enquanto houver operação, antes de migrações e encerramentos; teste de recuperação mensal e após mudança de versão. RPO proposto 24 h, RTO a medir; não prometer SLA sem testes. Sem agendamento nesta etapa.
- Retenção operacional sugerida: 7 diários, 4 semanais e 12 mensais, mais arquivos finais anuais conforme obrigação institucional e jurídica. Rotação futura só após aprovação, nunca automática nesta versão. Preservar registros sujeitos a retenção obrigatória ou litígio; não presumir que 5/10 anos bastam.
- Para reduzir efetivamente o Neon: implementar leitura de arquivo histórico autenticada por instituição, catálogo, validação de completude incluindo dependências entre tabelas/entregas/auditoria, testes de restauração e conferência de documentos originais. Somente após aprovação da política de retenção, duas cópias independentes verificadas e autorização explícita, preparar migração de dados fechados e plano de reversão. Nenhuma exclusão, VACUUM FULL ou mudança de banco nesta entrega. Exportar uma cópia, sozinho, não libera espaço.
- P10.2 otimização de consultas, P10.6 integração de arquivo histórico e backup de objetos/serviços externos, P10.7 ensaio real de capacidade permanecem necessários. R$ 0 em contratação nova; espaço físico necessário para backups dependerá do volume real.

## Validação
Workflow isolado aplica esquema P0–P9 e Storage, executa regressão e ensaio de backup/restore com dados fictícios. Compara todas as tabelas ordinárias dos schemas public, neon_auth e business por contagem e digest de conteúdo ordenado; testa chave incorreta, adulteração, sobrescrita, restauração insegura, isolamento de exportação anual e preservação da origem. Não é homologação do Neon gerenciado nem de arquivos R2 reais. 
