# Cloudflare migration — staging
Reuse the existing Node HTTP server through the Workers Node HTTP bridge. Keep PostgreSQL transactions and RLS unchanged. Deploy from service-desk/api only, never from the portal root. Set DATABASE_URL (restricted login) and SD_JWT_SECRET using Worker secrets, not Git. Validate pg TLS, connection lifecycle, crypto/scrypt, HTTP bridge and all routes in staging before routing real traffic. Central identity exchange is not implemented. Do not switch frontend endpoints until integration tests pass.

## Deployment configuration
Production branch: `feature/service-desk-cloudflare`. Root directory: `service-desk/api`. Build: `npm install`. Deploy: `npx wrangler deploy --config wrangler.jsonc`. A retry of an older main-branch build will not contain the Worker configuration.
