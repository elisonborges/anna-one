-- Projection of the public signing keys already exposed by Neon Auth JWKS.
-- Never read or return privateKey. No grant on the authentication schema/table.
CREATE FUNCTION anna_sd_bridge.public_jwks_v1()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO pg_catalog,pg_temp
AS $$
 SELECT jsonb_build_object('keys',COALESCE(jsonb_agg(jsonb_build_object(
  'kid',j.id::text,'kty','OKP','crv','Ed25519','alg','EdDSA','use','sig','x',j."publicKey"::jsonb->>'x'
 ) ORDER BY j."createdAt" DESC),'[]'::jsonb))
 FROM neon_auth.jwks j
 WHERE j.alg='EdDSA' AND j.crv='Ed25519'
   AND j."publicKey"::jsonb->>'kty'='OKP'
   AND j."publicKey"::jsonb->>'crv'='Ed25519'
   AND j."publicKey"::jsonb->>'x' ~ '^[A-Za-z0-9_-]{43}$'
   AND (j."expiresAt" IS NULL OR j."expiresAt">now())
$$;
REVOKE ALL ON FUNCTION anna_sd_bridge.public_jwks_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_sd_bridge.public_jwks_v1() TO anna_sd_portal_reader;
