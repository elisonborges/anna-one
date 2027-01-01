-- Internal fictional fleet agreements and delivered-service reconciliation.
CREATE TABLE anna_auto.pilot_contract_revisions(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, contract_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision IN(1,2)), id uuid NOT NULL, fleet_id uuid NOT NULL,
 label text NOT NULL CHECK(label ~ '^Contrato fictício [0-9]{1,6}$'),
 starts_on date NOT NULL, ends_on date NOT NULL CHECK(ends_on>=starts_on),
 ceiling_cents integer NOT NULL CHECK(ceiling_cents BETWEEN 1 AND 1000000000),
 interval_days integer NOT NULL CHECK(interval_days BETWEEN 1 AND 730),
 interval_km integer NOT NULL CHECK(interval_km BETWEEN 100 AND 100000),
 active boolean NOT NULL, request jsonb NOT NULL, actor uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,contract_id,revision), UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,fleet_id) REFERENCES anna_auto.pilot_fleets(organization_id,unit_id,id)
);
CREATE TABLE anna_auto.pilot_contract_services(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, id uuid NOT NULL,
 contract_id uuid NOT NULL, contract_revision integer NOT NULL CHECK(contract_revision=1),
 intake_id uuid NOT NULL, workshop_revision integer NOT NULL,
 total_cents integer NOT NULL CHECK(total_cents>=0), order_code text NOT NULL,
 delivered_on date NOT NULL, request jsonb NOT NULL, actor uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,id), UNIQUE(organization_id,unit_id,intake_id),
 FOREIGN KEY(organization_id,unit_id,contract_id,contract_revision) REFERENCES anna_auto.pilot_contract_revisions(organization_id,unit_id,contract_id,revision),
 FOREIGN KEY(organization_id,unit_id,intake_id,workshop_revision) REFERENCES anna_auto.pilot_workshop_events(organization_id,unit_id,intake_id,revision)
);
CREATE INDEX auto_contract_usage ON anna_auto.pilot_contract_services(organization_id,unit_id,contract_id);
ALTER TABLE anna_auto.pilot_contract_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_contract_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_contract_revisions USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.pilot_contract_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_contract_services FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_contract_services USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_contract_revisions,anna_auto.pilot_contract_services FROM PUBLIC;
