# AnnA Inventory v0.1.17 — auditoria e consolidação operacional
Data: 23/12/2026. Base v0.1.16.
## Correções verificadas
- Baixa **e reativação** agora exigem que credenciais de sincronização antigas estejam revogadas e o perfil de rede desativado. Termos abertos já eram bloqueados. A mudança evita que uma credencial antiga volte a funcionar ou que um alvo permaneça autorizado após a baixa. A interface exige confirmação explícita, informa o motivo do bloqueio e preserva histórico/etiqueta.
- Quando a coleta institucional de rede estiver desativada, Master/admin ainda pode desativar o perfil existente sem alterar alvo, tipo ou identificação. A reativação de coleta exige nova autorização explícita. Dados ausentes não são exibidos como 01/01/1970.
- Migração 016 aditiva, sem exclusão ou alteração de registros históricos. Nenhum recurso opcional habilitado em produção.
## Simulação integrada
Ambiente PostgreSQL descartável, instituições fictícias A/B, Master, administrador, operador, consulta e administrador estrangeiro. Worker real e SQL real (adaptador HTTP Neon local); Portal/JWT e retorno do Service Desk simulados. Sem escrever em produção, emitir e-mails ou consultar rede real.
1. Login central simulado, seleção por perfil, acesso negado sem sessão e fora da instituição.
2. Cadastro, patrimônio duplicado, QR estável, consulta protegida.
3. Importação assistida com correspondências, confirmação idempotente; localização estruturada e revisão otimista.
4. Conferência física, duplicidade de leitura, fechamento e relatório.
5. Coleta técnica, pareamento, credencial opaca, reenvio idempotente, proteção de rotas.
6. Qualidade, garantia e manutenção preventiva com histórico.
7. Termo de entrega, aceite exclusivamente pelo destinatário, devolução, bloqueio de baixa em aberto.
8. Impressoras/rede, inspeção, SNMP fictício, restrição a perfis autorizados.
9. CSV/PDF gerencial e contrato cliente Service Desk (mock).
10. Baixa, revogação, reativação e bloqueio de credencial anterior; relatório histórico preservado.
11. Revogação de acesso central e isolamento de instituições.
Resultado local: 80 requisições ao Worker, 146 transações/consultas pelo adaptador de PostgreSQL; 11 grupos aprovados. Browser Chromium mobile 390px e desktop 1280px com Worker/SQL reais, identidades simuladas: cadastro, movimentação, aceite/devolução, perfil de rede, bloqueio e baixa, CSV/PDF. Teste concorrente demonstrou que a baixa espera uma emissão de credencial concorrente e rejeita a autorização ainda ativa.
## Auditoria de segurança
- Verificação de metadados de produção anterior à migração: 34 tabelas com RLS ativo e forçado; somente assets admite INSERT/UPDATE direto pelo runtime; nenhuma tabela admite DELETE. Tabelas sensíveis de termos, credenciais, rede e exportação sem leitura direta. 54 funções, nenhuma EXECUTE para PUBLIC; todas as 44 SECURITY DEFINER têm search_path fixado. Conta runtime sem BYPASSRLS. Autoridade central sem acesso direto a usuários, vínculos ou permissões.
- npm audit --omit=dev: zero vulnerabilidades conhecidas. Validação da versão e bloqueio de rotas sem sessão na produção, sem criar bens ou termos.
## Repetição
CI executa 119 testes Node, 5 Python, 16 suítes SQL e simulação operacional acima. Os scripts exigem banco descartável local com fixtures aplicadas; nunca execute no Neon de produção. Use INVENTORY_E2E_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres npm run test:operational. Para browser, instale Chromium Playwright (`npx playwright install chromium`) e use `npm run test:browser` com a mesma variável. O banco de CI é temporário.
## Pendências reais
Piloto institucional com administrador/operador/consulta autorizados, equipamentos Windows/AnnA Infra, QR e impressão física, planilha real, SNMPv3 em equipamento autorizado, validação física de entrega/devolução. A integração Service Desk foi validada aqui no contrato cliente simulado; teste ponta a ponta com organização real e recursos liberados continua pendente. Não declarar aceite institucional sem estes testes; não liberar funcionalidades automaticamente.
