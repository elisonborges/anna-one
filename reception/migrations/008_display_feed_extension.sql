CREATE OR REPLACE FUNCTION agenda_display.screen_feed(p_id uuid, p_channel uuid, p_screen uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'business'
AS $function$
DECLARE agenda_items jsonb; classroom_items jsonb; reception_items jsonb; merged_items jsonb;
BEGIN
 SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.event_date,x.template),'[]'::jsonb) INTO agenda_items
 FROM (
 SELECT a.template,a.event_date,to_char(a.event_time,'HH24:MI') AS event_time,
 greatest(0,least(20,floor(extract(epoch FROM (a.ends_at-now())))::int)) AS ttl_seconds
 FROM agenda_display.publications a JOIN agenda_display.policies p ON p.institution_id=a.institution_id AND p.enabled AND p.generation=a.generation
 WHERE a.institution_id=p_id AND a.channel_id=p_channel AND a.screen_id=p_screen
 AND a.revoked_at IS NULL AND a.starts_at<=now() AND a.ends_at>now()+interval '1 second'
 AND agenda_display.agenda_enabled(p_id)
 AND agenda_display.calendar_matches(p_id,a.template,a.event_date)
 AND business.master_display_screen_allowed(p_id,p_channel,p_screen)
 ORDER BY a.event_date,a.template,a.id LIMIT 12
 ) x;
 IF jsonb_array_length(agenda_items)>=12 THEN RETURN agenda_items; END IF;
 BEGIN
  classroom_items=agenda_display.classroom_screen_feed(p_id,p_channel,p_screen);
  merged_items=(SELECT COALESCE(jsonb_agg(item ORDER BY ord),'[]'::jsonb) FROM (SELECT item,ord FROM jsonb_array_elements(agenda_items||classroom_items) WITH ORDINALITY AS x(item,ord) ORDER BY ord LIMIT 12) y);
 EXCEPTION WHEN OTHERS THEN merged_items=agenda_items;
 END;
 IF jsonb_array_length(merged_items)>=12 THEN RETURN merged_items; END IF;
 BEGIN
  reception_items=reception_bridge.screen_feed(p_id,p_channel,p_screen);
  RETURN (SELECT COALESCE(jsonb_agg(item ORDER BY ord),'[]'::jsonb) FROM (SELECT item,ord FROM jsonb_array_elements(merged_items||reception_items) WITH ORDINALITY AS x(item,ord) ORDER BY ord LIMIT 12) y);
 EXCEPTION WHEN OTHERS THEN RETURN merged_items;
 END;
END $function$
;
