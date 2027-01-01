-- Legacy intakes retain their original workflow. New intake inserts explicitly enable detailed inspection.
ALTER TABLE anna_auto.pilot_intakes ADD COLUMN inspection_required boolean NOT NULL DEFAULT false;
CREATE TABLE anna_auto.pilot_inspections(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, intake_id uuid NOT NULL, id uuid NOT NULL,
 phase text NOT NULL CHECK(phase IN('receipt','delivery')), odometer integer NOT NULL CHECK(odometer BETWEEN 0 AND 3000000),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object'),
 images jsonb NOT NULL CHECK(jsonb_typeof(images)='array' AND jsonb_array_length(images)<=2 AND octet_length(images::text)<=33000),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,id), UNIQUE(organization_id,unit_id,intake_id,phase),
 FOREIGN KEY(organization_id,unit_id,intake_id) REFERENCES anna_auto.pilot_intakes(organization_id,unit_id,id)
);
ALTER TABLE anna_auto.pilot_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_inspections FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_inspections USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_inspections FROM PUBLIC;
