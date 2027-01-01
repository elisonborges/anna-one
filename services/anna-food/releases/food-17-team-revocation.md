# AnnA Food 0.0.22 — revogação individual concorrente
- Todas as rotas de equipe passam a conferir o vínculo exato, inclusive instante da concessão, função, validade, unidade ativa e escopo fictício no mesmo bloco transacional das leituras e gravações.
- Bloqueio de organização compartilhado com a revogação, mudança de equipe e inativação da unidade: se a revogação preceder a operação, a operação é negada; uma concessão nova não revalida uma tentativa anterior.
- A equipe aceita no máximo 50 vínculos inequívocos, sem mudanças nas permissões Master, pedidos, histórico ou banco. Nenhum piloto foi ativado, nenhum dado real enviado.
