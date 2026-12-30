-- Read-only aggregate indicators. Comanda amounts are not received money.
CREATE FUNCTION anna_barber.indicators(p_org uuid,p_unit uuid,p_from date,p_to date,p_pro uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE u anna_barber.units%ROWTYPE; result jsonb;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) OR p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>30 THEN RAISE EXCEPTION 'Invalid report scope or range' USING ERRCODE='23514'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit;
 IF NOT FOUND OR (p_pro IS NOT NULL AND NOT EXISTS(SELECT 1 FROM anna_barber.professionals WHERE organization_id=p_org AND unit_id=p_unit AND id=p_pro)) THEN RAISE EXCEPTION 'Report scope unavailable' USING ERRCODE='42501'; END IF;
 WITH bookings AS MATERIALIZED(
  SELECT day,professional_id,CASE WHEN status='pending' AND expires_at<=now() THEN 'expired' ELSE status END AS status
  FROM anna_barber.bookings WHERE organization_id=p_org AND unit_id=p_unit AND day BETWEEN p_from AND p_to AND (p_pro IS NULL OR professional_id=p_pro)
 ), queue AS MATERIALIZED(
  SELECT q.id,q.day,q.state,q.source,COALESCE(q.assigned_professional_id,q.requested_professional_id) pro,
  a.state tab_state,a.total_cents,a.items
  FROM anna_barber.queue_entries q LEFT JOIN LATERAL(
   SELECT r.state,r.total_cents,r.items FROM anna_barber.attendance_revisions r WHERE r.organization_id=q.organization_id AND r.unit_id=q.unit_id AND r.entry_id=q.id ORDER BY r.revision DESC LIMIT 1
  ) a ON true
  WHERE q.organization_id=p_org AND q.unit_id=p_unit AND q.day BETWEEN p_from AND p_to AND (p_pro IS NULL OR COALESCE(q.assigned_professional_id,q.requested_professional_id)=p_pro)
 ), daily AS (
  SELECT d::date AS day,(SELECT count(*) FROM bookings b WHERE b.day=d::date AND b.status='confirmed') AS confirmed,
  (SELECT count(*) FROM queue q WHERE q.day=d::date AND q.state='completed') AS completed,
  (SELECT count(*) FROM queue q WHERE q.day=d::date AND q.tab_state='closed') AS closed,
  (SELECT COALESCE(sum(total_cents),0) FROM queue q WHERE q.day=d::date AND q.tab_state='closed') AS total
  FROM generate_series(p_from::timestamp,p_to::timestamp,interval '1 day') d
 ), team AS (
  SELECT p.id,p.display_name AS name,p.active,
  (SELECT count(*) FROM bookings b WHERE b.professional_id=p.id AND b.status='confirmed') AS confirmed,
  (SELECT count(*) FROM queue q WHERE q.pro=p.id AND q.state='completed') AS completed,
  (SELECT count(*) FROM queue q WHERE q.pro=p.id AND q.tab_state='closed') AS closed,
  (SELECT COALESCE(sum(total_cents),0) FROM queue q WHERE q.pro=p.id AND q.tab_state='closed') AS total
  FROM anna_barber.professionals p WHERE p.organization_id=p_org AND p.unit_id=p_unit AND (p_pro IS NULL OR p.id=p_pro)
 ), service_stats AS (
  SELECT x->>'id' AS id,x->>'title' AS title,count(*) AS quantity,sum((x->>'price')::bigint) AS total
  FROM queue q CROSS JOIN LATERAL jsonb_array_elements(q.items) x WHERE q.tab_state='closed'
  GROUP BY x->>'id',x->>'title' ORDER BY quantity DESC,total DESC,title LIMIT 50
 )
 SELECT jsonb_build_object(
 'unit',u.display_name,'from',p_from,'to',p_to,'professionalId',p_pro,
 'bookings',(SELECT jsonb_build_object('confirmed',count(*) FILTER(WHERE status='confirmed'),'pending',count(*) FILTER(WHERE status='pending'),'canceled',count(*) FILTER(WHERE status='canceled'),'rejected',count(*) FILTER(WHERE status='rejected'),'expired',count(*) FILTER(WHERE status='expired'),'rescheduled',count(*) FILTER(WHERE status='rescheduled')) FROM bookings),
 'attendance',(SELECT jsonb_build_object('waiting',count(*) FILTER(WHERE state='waiting'),'called',count(*) FILTER(WHERE state='called'),'inService',count(*) FILTER(WHERE state='in_service'),'completed',count(*) FILTER(WHERE state='completed'),'canceled',count(*) FILTER(WHERE state='canceled'),'noShow',count(*) FILTER(WHERE state='no_show'),'scheduledCompleted',count(*) FILTER(WHERE state='completed' AND source='appointment'),'walkinCompleted',count(*) FILTER(WHERE state='completed' AND source<>'appointment'),'closedTabs',count(*) FILTER(WHERE tab_state='closed'),'draftTabs',count(*) FILTER(WHERE tab_state='draft'),'missingTabs',count(*) FILTER(WHERE state='completed' AND tab_state IS NULL),'closedTotal',COALESCE(sum(total_cents) FILTER(WHERE tab_state='closed'),0)) FROM queue),
 'daily',(SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.day),'[]') FROM daily d),
 'team',(SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.completed DESC,t.name),'[]') FROM team t),
 'services',(SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.quantity DESC,s.total DESC,s.title),'[]') FROM service_stats s)
 ) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION anna_barber.indicators(uuid,uuid,date,date,uuid) FROM PUBLIC;
