-- Preventive maintenance is a private, append-only, synthetic pilot. No external messaging.
CREATE TABLE anna_auto.pilot_preventive_revisions(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, plan_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 100), id uuid NOT NULL,
 vehicle_id uuid NOT NULL, category text NOT NULL CHECK(category IN('oil','filters','tires','brakes','general','other')),
 action text NOT NULL CHECK(action IN('create','edit','complete','toggle')),
 due_day date CHECK(due_day BETWEEN DATE '2000-01-01' AND DATE '2099-12-31'),
 due_km integer CHECK(due_km BETWEEN 0 AND 3000000),
 interval_days integer CHECK(interval_days BETWEEN 1 AND 730),
 interval_km integer CHECK(interval_km BETWEEN 1 AND 100000),
 active boolean NOT NULL, reminder_enabled boolean NOT NULL,
 completed_day date CHECK(completed_day BETWEEN DATE '2000-01-01' AND DATE '2099-12-31'),
 completed_km integer CHECK(completed_km BETWEEN 0 AND 3000000),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object' AND octet_length(request::text)<=1024),
 actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,plan_id,revision),
 UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,vehicle_id) REFERENCES anna_auto.pilot_vehicles(organization_id,unit_id,id),
 CHECK(due_day IS NOT NULL OR due_km IS NOT NULL),
 CHECK(interval_days IS NULL OR due_day IS NOT NULL),
 CHECK(interval_km IS NULL OR due_km IS NOT NULL),
 CHECK((revision=1 AND action='create' AND id=plan_id) OR (revision>1 AND action<>'create' AND id<>plan_id)),
 CHECK((action='complete' AND completed_day IS NOT NULL AND completed_km IS NOT NULL) OR
       (action<>'complete' AND completed_day IS NULL AND completed_km IS NULL))
);
ALTER TABLE anna_auto.pilot_preventive_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_preventive_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_preventive_revisions USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_preventive_revisions FROM PUBLIC;
-- Latest actual meter reading, incl. receipt/delivery and return; no estimate or due-km used.
CREATE VIEW anna_auto.pilot_preventive_meter WITH (security_invoker=true) AS
SELECT DISTINCT ON(organization_id,unit_id,vehicle_id) organization_id,unit_id,vehicle_id,odometer,recorded_at,source
FROM (
 SELECT organization_id,unit_id,id AS vehicle_id,odometer,created_at AS recorded_at,'registration'::text AS source,0 AS rank,id FROM anna_auto.pilot_vehicles
 UNION ALL
 SELECT organization_id,unit_id,vehicle_id,odometer,created_at,'intake',1,id FROM anna_auto.pilot_intakes
 UNION ALL
 SELECT i.organization_id,i.unit_id,n.vehicle_id,i.odometer,i.created_at,'inspection',2,i.id FROM anna_auto.pilot_inspections i
 JOIN anna_auto.pilot_intakes n ON n.organization_id=i.organization_id AND n.unit_id=i.unit_id AND n.id=i.intake_id
 UNION ALL
 SELECT a.organization_id,a.unit_id,n.vehicle_id,(a.request->>'odometer')::integer,a.created_at,'return',3,a.id FROM anna_auto.pilot_aftercare_events a
 JOIN anna_auto.pilot_intakes n ON n.organization_id=a.organization_id AND n.unit_id=a.unit_id AND n.id=a.intake_id
 WHERE a.action='return_open' AND a.request->>'odometer' ~ '^[0-9]{1,7}$'
) readings ORDER BY organization_id,unit_id,vehicle_id,recorded_at DESC,rank DESC,id DESC;
REVOKE ALL ON anna_auto.pilot_preventive_meter FROM PUBLIC;
