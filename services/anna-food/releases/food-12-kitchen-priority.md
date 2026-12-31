# AnnA Food 0.0.17 — cozinha inteligente
- Setor e tempo estimado de preparo por produto (1–180 min), com snapshots imutáveis nos pedidos novos. Legado usa cozinha e meta interna de 20 min.
- Prioridade pela meta imediata ou horário agendado: fila ordenada antes do limite, alertas de atraso e iminência (5 min), tempo desde registro e preparo efetivo.
- Visões e tickets por setor. Ações de status continuam gerais, apenas em Todos os setores; não simulam conclusão parcial.
- Sem dados novos em produção, sem migração, mensagens ou cobrança. Em falha de conexão a fila fica sinalizada e ações são bloqueadas até nova leitura.
