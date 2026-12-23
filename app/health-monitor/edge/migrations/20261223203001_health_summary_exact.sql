BEGIN;
CREATE OR REPLACE FUNCTION public.health_monitor_summary_v1(p_days integer)
RETURNS TABLE(service_code text,checked_at timestamptz,healthy boolean,latency_ms integer,details text,total_samples bigint,healthy_samples bigint,failed_samples bigint,average_latency_ms numeric,first_sample timestamptz,last_sample timestamptz,recent_samples jsonb)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
BEGIN
 IF p_days IS NULL OR p_days NOT IN(1,7,30) THEN RAISE EXCEPTION 'invalid_period'; END IF;
 RETURN QUERY
 WITH configured(code) AS (VALUES ('anna_one'),
   ('projetos_escolares'),
   ('agenda_educacional'),
   ('neon_agenda'),
   ('central_labpc'),
   ('supabase_auth_labpc'),
   ('anna_one_master_page'),
   ('anna_virtual_widget'),
   ('labpc_portal'),
   ('anna_flow_public'),
   ('health_monitor_page'),
   ('service_desk_portal'),
   ('agenda_portal'),
   ('eduplay_portal'),
   ('eduplay_quiz_arena'),
   ('eduplay_gamelab'),
   ('anna_home_page'),
   ('anna_login_page'),
   ('anna_health_widget'),
   ('nexus_portal'),
   ('classroom_portal'),
   ('reception_portal'),
   ('inventory_portal'),
   ('connect_portal'),
   ('display_portal'),
   ('flow_api_health'),
   ('classroom_api_health'),
   ('reception_api_health')),
 codes AS (SELECT code FROM configured UNION SELECT DISTINCT h.service_code FROM public.health_monitor_checks h)
 SELECT c.code,l.checked_at,l.healthy,l.latency_ms,l.details,
    a.total,a.good,a.failed,a.avg_ms,a.first_sample,a.last_sample,coalesce(r.recent,'[]'::jsonb)
 FROM codes c
 LEFT JOIN LATERAL (
   SELECT h.checked_at,h.healthy,h.latency_ms,h.details
     FROM public.health_monitor_checks h WHERE h.service_code=c.code AND h.checked_at<=now()
     ORDER BY h.checked_at DESC LIMIT 1
 ) l ON true
 LEFT JOIN LATERAL (
   SELECT count(*) AS total,count(*) FILTER(WHERE h.healthy) AS good,count(*) FILTER(WHERE NOT h.healthy) AS failed,
    round(avg(h.latency_ms),1) AS avg_ms,min(h.checked_at) AS first_sample,max(h.checked_at) AS last_sample
   FROM public.health_monitor_checks h WHERE h.service_code=c.code
     AND h.checked_at>=now()-make_interval(days=>p_days) AND h.checked_at<=now()
 ) a ON true
 LEFT JOIN LATERAL (
   SELECT jsonb_agg(to_jsonb(z) ORDER BY z.checked_at DESC) AS recent
   FROM (SELECT h.service_code,h.checked_at,h.healthy,h.latency_ms FROM public.health_monitor_checks h
         WHERE h.service_code=c.code AND h.checked_at<=now() ORDER BY h.checked_at DESC LIMIT 12) z
 ) r ON true
 ORDER BY l.checked_at DESC NULLS LAST,c.code LIMIT 501;
END $$;
REVOKE ALL ON FUNCTION public.health_monitor_summary_v1(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.health_monitor_summary_v1(integer) TO service_role;
COMMIT;
