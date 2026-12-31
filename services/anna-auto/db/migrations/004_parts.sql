-- Append-only automotive catalog metadata and imported Commerce reference packets.
CREATE TABLE anna_auto.pilot_part_revisions(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, part_id uuid NOT NULL, revision integer NOT NULL CHECK(revision BETWEEN 1 AND 99),
 id uuid NOT NULL, sku text NOT NULL CHECK(sku ~ '^AUTO-DEMO-[0-9]{4}$'),
 category text NOT NULL CHECK(category IN('filter','brake','tire','electrical','body','other')),
 vehicle_id uuid NOT NULL, fitment jsonb NOT NULL CHECK(jsonb_typeof(fitment)='object'),
 enabled boolean NOT NULL, actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 request jsonb NOT NULL CHECK(jsonb_typeof(request)='object'),
 PRIMARY KEY(organization_id,unit_id,part_id,revision),
 UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,vehicle_id) REFERENCES anna_auto.pilot_vehicles(organization_id,unit_id,id)
);
CREATE INDEX auto_part_sku ON anna_auto.pilot_part_revisions(organization_id,unit_id,sku);
CREATE TABLE anna_auto.pilot_stock_references(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, id uuid NOT NULL,
 captured_at timestamptz NOT NULL, packet jsonb NOT NULL CHECK(jsonb_typeof(packet)='object'),
 actor uuid NOT NULL, received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,id),
 UNIQUE(organization_id,id),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_auto.units(organization_id,id)
);
CREATE INDEX auto_reference_time ON anna_auto.pilot_stock_references(organization_id,unit_id,captured_at DESC);
ALTER TABLE anna_auto.pilot_part_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_part_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_part_revisions USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.pilot_stock_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_stock_references FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_stock_references USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_part_revisions,anna_auto.pilot_stock_references FROM PUBLIC;
