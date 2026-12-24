# Integração técnica AnnA Analytics v0.3.6 — 24/12/2026

- Contratos GET públicos: apresentação `https://analytics.annaone.com.br/` com marcador AnnA Analytics; `https://anna-analytics.elisonborg.workers.dev/health` com service=anna-analytics, status=ok, database=ok, runtime=cloudflare.
- Health Monitor v1.5 amplia o mesmo coletor Cron/diário em dois serviços, sem nova agenda, email ou custo. Migração e testes em elisonborges/annaone-health-monitor, supabase/collector/20261224042500_health_analytics_coverage.sql.
- O painel Master e Gestão à Vista reconhecem os códigos analytics_portal e analytics_api_health. O catálogo institucional inclui apenas a superfície pública como opção sem liberar nenhuma organização.
- Connect v0.6.0 catálogo registra vínculos c29 e c30; lê a projeção técnica protegida já existente, exibe nome amigável, horário, latência e situação amostrada. Não consulta propriedades, chaves, relatórios, eventos, consentimento ou visitantes. Não envia comandos para Analytics.
- Nenhuma coleta real, permissão de módulo Portal ou alerta adicional ativado. Sondagem técnica não comprova login integral ou operação analítica. A homologação das permissões e coleta por instituição é separada.
