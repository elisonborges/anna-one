-- Internal fictional institutional opportunities and administrative billing review.
CREATE TABLE anna_auto.pilot_institutional_revisions(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, case_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 10), id uuid NOT NULL,
 customer_id uuid NOT NULL, contract_id uuid, contract_revision integer CHECK(contract_revision=1),
 label text NOT NULL CHECK(label ~ '^Processo fictício [0-9]{1,6}$'),
 kind text NOT NULL CHECK(kind IN('tender','institutional')),
 deadline date NOT NULL,
 status text NOT NULL CHECK(status IN('draft','reviewed','closed','cancelled')),
 checklist jsonb NOT NULL CHECK(jsonb_typeof(checklist)='object'),
 request jsonb NOT NULL, actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,case_id,revision), UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,customer_id) REFERENCES anna_auto.pilot_customers(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,contract_id,contract_revision) REFERENCES anna_auto.pilot_contract_revisions(organization_id,unit_id,contract_id,revision),
 CHECK ((contract_id IS NULL AND contract_revision IS NULL) OR (contract_id IS NOT NULL AND contract_revision=1))
);
CREATE TABLE anna_auto.pilot_billing_revisions(
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, billing_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 10), id uuid NOT NULL,
 case_id uuid NOT NULL, case_revision integer NOT NULL, service_id uuid NOT NULL,
 status text NOT NULL CHECK(status IN('draft','reviewed','closed','cancelled')),
 checklist jsonb NOT NULL CHECK(jsonb_typeof(checklist)='object'),
 request jsonb NOT NULL, actor uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,billing_id,revision), UNIQUE(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,case_id,case_revision) REFERENCES anna_auto.pilot_institutional_revisions(organization_id,unit_id,case_id,revision),
 FOREIGN KEY(organization_id,unit_id,service_id) REFERENCES anna_auto.pilot_contract_services(organization_id,unit_id,id)
);
CREATE UNIQUE INDEX auto_billing_service_once ON anna_auto.pilot_billing_revisions(organization_id,unit_id,service_id) WHERE revision=1;
ALTER TABLE anna_auto.pilot_institutional_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_institutional_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_institutional_revisions USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.pilot_billing_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_billing_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_billing_revisions USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_institutional_revisions,anna_auto.pilot_billing_revisions FROM PUBLIC;
