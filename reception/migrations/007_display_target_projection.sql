-- Run on Display database only. No credentials, manifests or private display media returned.
CREATE SCHEMA reception_projection;
REVOKE ALL ON SCHEMA reception_projection FROM PUBLIC;
CREATE FUNCTION reception_projection.targets(p_inst uuid) RETURNS TABLE(channel_id uuid,channel_name text,screen_id uuid,screen_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT c.id,c.name,s.screen_id,s.name FROM public.display_managed_channels m JOIN public.display_channels c ON c.id=m.channel_id JOIN public.display_managed_screens s ON s.channel_id=c.id AND s.revoked_at IS NULL WHERE m.institution_id=p_inst ORDER BY c.name,s.name,s.screen_id LIMIT 200
$$;
REVOKE ALL ON FUNCTION reception_projection.targets(uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA reception_projection TO anna_reception_display_targets;
GRANT EXECUTE ON FUNCTION reception_projection.targets(uuid) TO anna_reception_display_targets;
