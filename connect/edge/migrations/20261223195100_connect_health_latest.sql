BEGIN;
-- Read-only, bounded projection; does not modify the Health Monitor or its history.
CREATE OR REPLACE FUNCTION public.connect_health_latest_v1()
RETURNS TABLE(service_code text,checked_at timestamptz,healthy boolean,latency_ms integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public
AS $$
 SELECT DISTINCT ON (h.service_code) h.service_code,h.checked_at,h.healthy,h.latency_ms
 FROM public.health_monitor_checks h
 WHERE h.service_code ~ '^[a-zA-Z0-9_-]{1,64}$'
 ORDER BY h.service_code,h.checked_at DESC
 LIMIT 501
$$;
REVOKE ALL ON FUNCTION public.connect_health_latest_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.connect_health_latest_v1() TO service_role;
COMMIT;
