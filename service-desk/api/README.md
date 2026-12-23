# AnnA Service Desk API — v0.12.1
Runtime oficial Cloudflare Workers, branch `feature/service-desk-cloudflare`, persistência Neon. A sessão é iniciada apenas com JWT do Portal AnnA One via POST /api/v1/auth/portal. A API devolve token local de 15 minutos vinculado a uma identidade central previamente conciliada. Toda rota protegida exige token local e X-Portal-Authorization, revalida identidade e autorização central e confere o vínculo local. O login local e a aceitação/emissão de convites locais descontinuados retornam 410, sem remover dados históricos.

Configuração exclusivamente em segredos: DATABASE_URL (login restrito anna_sd_app_login), SD_PORTAL_DATABASE_URL (login dedicado de leitura por função), SD_JWT_SECRET; vars SD_JWT_ISSUER e SD_JWT_AUDIENCE. Sem URLs ou senhas em arquivos. Consulte CLOUDFLARE.md para migrações e limites.

Rotas: GET /health, POST /api/v1/auth/portal, GET /api/v1/auth/profile, GET/POST /api/v1/tickets, GET /api/v1/units, rotas de gestão Master, branding e atendimento técnico. Os testes de rotas locais históricas permanecem para cobertura de componentes não expostos. 
