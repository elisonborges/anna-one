# AnnA Agenda — refinamento e estabilidade (etapa 8)

A revisão editorial central passa a compartilhar a implementação de IA para registros docentes, roteiros e comunicados. Configuração anterior OpenAI permanece padrão; o provedor Groq, originalmente utilizado pela Revisora, pode ser escolhido explicitamente com AGENDA_AI_PROVIDER=groq. AGENDA_AI_ENABLED=true, AGENDA_AI_API_KEY e AGENDA_AI_MODEL são necessários para ambos. Valor diferente dos provedores permitidos falha fechado sem chamada. Chave e modelo permanecem no servidor; não há fallback, agenda de execução ou ativação de provedor nesta entrega. Verificar cota, privacidade, conta e modelo antes de habilitar. Não enviar dados pessoais de alunos.
A IA é sugestão: resposta JSON com chaves exatas e limites, preservação de campos vazios, números/referências, URLs, e-mails e negações. Se divergir, mensagem de revisão humana e nenhum dado alterado. A validação final pelo revisor continua obrigatória, sem exigir edição do texto. Não substitui validação semântica humana, aprovação institucional, confirmação de aula ou liberação para impressão/distribuição.

Otimização P10.9: o mesmo resultado compacto de listagem diária e Diário selecionado passa a exigir uma consulta SQL por rota depois da autorização central. Preservadas escopos, assinaturas, filtros, paginação, rascunhos de outros docentes, timestamps, fechamento e consultas completas de detalhes. Não há alteração de banco, concessões ou cache de permissões.
Teste de carga comparativo usa as mesmas requisições compactas nas versões anterior e atual, 500 docentes fictícios, 90 mil registros e 45 mil confirmações. PostgreSQL local e JWT de teste; não mede latência de rede/Cloudflare/Neon. Valida equivalência do corpo de resposta, paginação, isolamento, confirmação e preservação. Resultados versionados em worker-auditoria/tests/results.

## Resultado (PostgreSQL 16.16, 1 núcleo DB + 1 núcleo cliente)
- 200 usuários, 600 pedidos: 1.600 → 1.200 consultas, P95 1,254 → 1,162 s.
- 500 usuários, 1.500 pedidos: 4.000 → 3.000 consultas (-25%), P95 2,949 → 2,657 s (-9,9%); P50 2,695 → 1,824 s. Meta P95 ≤2 s ainda não atingida neste cenário restrito.
- 500 gravações distintas, P95 455 ms, zero erros. 50 duplicadas bloqueadas sem sobrescrita. Carga sustentada 50 usuários, P95 134 ms, 5.082 pedidos sem falhas.
- Dados fictícios preservados: 90.000 lançamentos e 45.000 confirmações; 500 novos lançamentos esperados. Nenhum dado de produção utilizado.
- Regulagem da capacidade real depende do ambiente gratuito e do piloto, sem contratar serviços.
