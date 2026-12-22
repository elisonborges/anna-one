-- Isolated branch only. Synthetic data is reverted entirely.
DO $test$
DECLARE a bigint; b bigint; ua bigint; ub bigint; s1 bigint; s2 bigint; d1 bigint; d2 bigint; j uuid:=gen_random_uuid(); total record; incidents int; rejected boolean;
BEGIN
 BEGIN
  INSERT INTO flow_clients(name,segment) VALUES('TESTE supervisão A','outro') RETURNING id INTO a;
  INSERT INTO flow_clients(name,segment) VALUES('TESTE supervisão B','outro') RETURNING id INTO b;
  INSERT INTO flow_client_units(client_id,name) VALUES(a,'Unidade A') RETURNING id INTO ua;
  INSERT INTO flow_client_units(client_id,name) VALUES(b,'Unidade B') RETURNING id INTO ub;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(a,ua,'Serviço A') RETURNING id INTO s1;
  INSERT INTO flow_client_services(client_id,unit_id,name) VALUES(b,ub,'Serviço B') RETURNING id INTO s2;
  INSERT INTO flow_client_destinations(client_id,unit_id,name) VALUES(a,ua,'Guichê A') RETURNING id INTO d1;
  INSERT INTO flow_client_destinations(client_id,unit_id,name) VALUES(b,ub,'Guichê B') RETURNING id INTO d2;
  INSERT INTO flow_supervision_policies(unit_id,wait_minutes) VALUES(ua,7),(ub,7);
  IF EXISTS(SELECT 1 FROM flow_supervision_policies WHERE unit_id IN(ua,ub) AND enabled) THEN RAISE EXCEPTION 'alerts enabled by default'; END IF;
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id,destination_id,occurred_at) VALUES(j,a,ua,'issue',s1,NULL,now()-interval '40 minutes'),(j,a,ua,'call',s1,d1,now()-interval '30 minutes');
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id,destination_id,occurred_at,source_unit_id,target_unit_id,target_service_id) VALUES(j,a,ua,'transfer',s1,d1,now()-interval '20 minutes',ua,ub,s2),(j,b,ub,'transfer',s2,NULL,now()-interval '20 minutes',ua,ub,s2);
  INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id,destination_id,occurred_at) VALUES(j,b,ub,'call',s2,d2,now()-interval '15 minutes'),(j,b,ub,'finish',s2,d2,now()-interval '5 minutes');
  SELECT * INTO total FROM (
WITH base AS (
 SELECT e.* FROM flow_journey_events e WHERE e.unit_id=ANY(ARRAY[ua,ub]::bigint[]) AND e.occurred_at>=now()-make_interval(days=>1::integer)
 AND (NULL::bigint IS NULL OR e.service_id=NULL) AND (NULL::bigint IS NULL OR e.destination_id=NULL)
 AND (e.kind<>'transfer' OR e.source_unit_id IS NULL OR e.unit_id=e.source_unit_id)
), counts AS (
 SELECT unit_id,service_id,count(*) FILTER(WHERE kind='issue') AS issued,count(*) FILTER(WHERE kind='call') AS calls,count(*) FILTER(WHERE kind='recall') AS recalls,count(*) FILTER(WHERE kind='finish') AS finished,count(*) FILTER(WHERE kind='transfer') AS transfers,count(*) FILTER(WHERE kind='no_show') AS no_shows,count(*) FILTER(WHERE kind='cancel') AS cancelled,count(*) FILTER(WHERE kind='return_queue') AS returns
 FROM base GROUP BY GROUPING SETS ((unit_id,service_id),())
), waits AS (
 SELECT b.unit_id,b.service_id,extract(epoch FROM (b.occurred_at-ent.occurred_at))/60 AS minutes,p.wait_minutes AS target
 FROM base b JOIN LATERAL (
 SELECT e.id,e.occurred_at FROM flow_journey_events e WHERE e.journey_id=b.journey_id AND e.id<b.id AND e.kind IN ('issue','return_queue','transfer')
 AND CASE WHEN e.kind='transfer' THEN COALESCE(e.target_unit_id,e.unit_id) ELSE e.unit_id END=b.unit_id
 AND CASE WHEN e.kind='transfer' THEN COALESCE(e.target_service_id,e.service_id) ELSE e.service_id END=b.service_id
 AND (e.kind<>'transfer' OR e.target_unit_id IS NULL OR e.unit_id=e.target_unit_id)
 ORDER BY e.id DESC LIMIT 1
 ) ent ON true LEFT JOIN flow_supervision_policies p ON p.unit_id=b.unit_id
 WHERE b.kind='call' AND b.occurred_at>=ent.occurred_at AND NOT EXISTS(SELECT 1 FROM flow_journey_events x WHERE x.journey_id=b.journey_id AND x.id>ent.id AND x.id<b.id AND x.kind='call' AND x.unit_id=b.unit_id AND x.service_id=b.service_id)
), durations AS (
 SELECT b.unit_id,b.service_id,extract(epoch FROM (b.occurred_at-cal.occurred_at))/60 AS minutes FROM base b JOIN LATERAL (
 SELECT e.id,e.occurred_at FROM flow_journey_events e WHERE e.journey_id=b.journey_id AND e.id<b.id AND e.kind='call' AND e.unit_id=b.unit_id AND e.service_id=b.service_id AND e.destination_id=b.destination_id ORDER BY e.id DESC LIMIT 1
 ) cal ON true WHERE b.kind IN ('finish','transfer') AND b.occurred_at>=cal.occurred_at
 AND NOT EXISTS(SELECT 1 FROM flow_journey_events x WHERE x.journey_id=b.journey_id AND x.id>cal.id AND x.id<b.id AND x.kind IN ('no_show','return_queue','finish','transfer') AND x.unit_id=b.unit_id)
), w AS (
 SELECT unit_id,service_id,count(*) AS wait_samples,round((percentile_cont(.5) WITHIN GROUP(ORDER BY minutes))::numeric,1) AS wait_median,round((percentile_cont(.9) WITHIN GROUP(ORDER BY minutes))::numeric,1) AS wait_p90,count(*) FILTER(WHERE target IS NOT NULL) AS target_samples,count(*) FILTER(WHERE target IS NOT NULL AND minutes<=target) AS target_met FROM waits GROUP BY GROUPING SETS((unit_id,service_id),())
), d AS (
 SELECT unit_id,service_id,count(*) AS service_samples,round((percentile_cont(.5) WITHIN GROUP(ORDER BY minutes))::numeric,1) AS service_median,round((percentile_cont(.9) WITHIN GROUP(ORDER BY minutes))::numeric,1) AS service_p90 FROM durations GROUP BY GROUPING SETS((unit_id,service_id),())
)
SELECT c.*,w.wait_samples,w.wait_median,w.wait_p90,w.target_samples,w.target_met,d.service_samples,d.service_median,d.service_p90 FROM counts c LEFT JOIN w ON w.unit_id IS NOT DISTINCT FROM c.unit_id AND w.service_id IS NOT DISTINCT FROM c.service_id LEFT JOIN d ON d.unit_id IS NOT DISTINCT FROM c.unit_id AND d.service_id IS NOT DISTINCT FROM c.service_id ORDER BY c.unit_id NULLS FIRST,c.service_id NULLS FIRST
) h WHERE h.unit_id IS NULL;
  IF total.issued<>1 OR total.calls<>2 OR total.transfers<>1 OR total.finished<>1 OR total.wait_samples<>2 OR total.wait_median<>7.5 OR total.service_samples<>2 OR total.service_median<>10 OR total.target_samples<>2 OR total.target_met<>1 THEN RAISE EXCEPTION 'metric pairs or transfer count incorrect: %',row_to_json(total); END IF;
  INSERT INTO flow_supervision_incidents(unit_id,kind,source_key,severity,message,value,threshold) VALUES(ua,'queue_limit','service:1','warning','Fila acima da meta',10,5);
  INSERT INTO flow_supervision_incidents(unit_id,kind,source_key,severity,message,value,threshold) VALUES(ua,'queue_limit','service:1','critical','Fila acima da meta',12,5) ON CONFLICT(unit_id,kind,source_key) WHERE resolved_at IS NULL DO UPDATE SET value=EXCLUDED.value,severity=EXCLUDED.severity,last_seen_at=now();
  SELECT count(*) INTO incidents FROM flow_supervision_incidents WHERE unit_id=ua AND resolved_at IS NULL;
  IF incidents<>1 THEN RAISE EXCEPTION 'duplicate incident'; END IF;
  UPDATE flow_supervision_incidents SET acknowledged_at=now(),acknowledged_by='user:1' WHERE unit_id=ua;
  UPDATE flow_supervision_incidents SET resolved_at=now(),resolution='recovered' WHERE unit_id=ua AND resolved_at IS NULL AND NOT (kind||':'||source_key=ANY(ARRAY[]::text[]));
  IF EXISTS(SELECT 1 FROM flow_supervision_incidents WHERE unit_id=ua AND resolved_at IS NULL) THEN RAISE EXCEPTION 'incident not resolved'; END IF;
  INSERT INTO flow_supervision_incidents(unit_id,kind,source_key,severity,message,value,threshold) VALUES(ua,'queue_limit','service:1','warning','Novo episódio',6,5);
  IF (SELECT count(*) FROM flow_supervision_incidents WHERE unit_id=ua)<>2 THEN RAISE EXCEPTION 'recurrence did not preserve history'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
 END;
END;
$test$;
