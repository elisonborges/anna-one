# AnnA Connect v1.9 — Etapa 2 · segurança e autoria
23/12/2026

## Inspeção
No projeto Supabase usado pelo Connect, as cinco tabelas connect_* tinham RLS habilitada, nenhuma policy pública, sem acesso direto de anon/authenticated. As duas RPCs de ocorrência já eram SECURITY INVOKER, não executáveis por esses perfis. A base anterior à migração tinha 2 eventos, 0 vínculos, 0 execuções institucionais e 0 ocorrências/ações. Nenhum registro é removido. A lacuna era a ausência de autoria individual e auditoria atômica do vínculo, além da sessão visual não bloquear automaticamente após revogação.

## Alteração
- Autorização Master segue no Worker central, por requisição, antes das fontes internas. JWT malformado e ação sem identificador UUID validado são rejeitados. Não se aceita identidade informada no corpo.
- A migração aditiva cria quatro campos UUID opcionais para preservar o histórico legado e três RPCs v2 SECURITY INVOKER (search_path fixo, execução apenas service_role). Vínculo institucional e evento de auditoria na mesma transação. Abertura/alterações de ocorrência preservam autor e histórico, com controle de estado e duplicidade.
- POST aceita JSON estrito com teto de bytes e apenas campos esperados, rejeitando antes da gravação. Sem alteração de regras de unidade, permissões dos demais módulos ou credenciais.
- Página Master revalida autorização durante uso (intervalo de 60 segundos, foco/retorno com verificação após 30 segundos) e bloqueia acesso e limpa conteúdo administrativo ao receber 401/403. O backend continua protegendo cada rota, independentemente da interface.
- Diagnóstico de resumo não grava; diagnóstico manual e consulta institucional identificam o Master quando a identidade validada está disponível. Eventos antigos mantêm autoria desconhecida. Nenhuma associação institucional criada em produção por este trabalho.

## Testes reproduzíveis em ambiente isolado
Node 24. Para teste SQL local: `npm install --no-save @electric-sql/pglite@0.6.4` e `node --test connect/security-db.test.mjs`. Para API: `node --test connect/stage1.test.mjs connect/security-edge.test.mjs`. Para navegador: instalar versões testadas playwright-core@1.66.1 e @sparticuz/chromium@158.0.1 e executar `node connect/security-browser.test.mjs` a partir da raiz do repositório. O teste de navegador simula o Portal e a API, sem contas reais. A API antiga e as RPCs antigas continuam compatíveis para rollback; novos clientes usam somente v2.

## Limites e próxima etapa
Master continua único administrador global do Connect. Administradores institucionais não recebem acesso global; as concessões por instituição e módulo serão tratadas na etapa seguinte. O segredo de serviço Supabase permanece exclusivo da função Edge; seu isolamento por credencial de menor privilégio exige mudança de infraestrutura e validação de dependências, não foi rotacionado nesta etapa. Health Monitor com medições antigas, sem inferir indisponibilidade. Sem plano pago novo.
