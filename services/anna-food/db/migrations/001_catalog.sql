-- FOOD-01: isolated, Master-only pilot; no public customer access or orders.
CREATE SCHEMA anna_food;
REVOKE ALL ON SCHEMA anna_food FROM PUBLIC;
CREATE TABLE anna_food.units(
 organization_id uuid NOT NULL,id uuid NOT NULL,slug text NOT NULL CHECK(slug ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
 active boolean NOT NULL DEFAULT false,public_enabled boolean NOT NULL DEFAULT false CHECK(NOT public_enabled),
 current_revision integer NOT NULL CHECK(current_revision BETWEEN 1 AND 2147483646),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,slug));
CREATE TABLE anna_food.menu_revisions(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,revision integer NOT NULL CHECK(revision BETWEEN 1 AND 2147483646),
 document jsonb NOT NULL CHECK(jsonb_typeof(document)='object' AND octet_length(document::text)<=131072 AND document ? 'revision' AND document->>'revision'=revision::text),
 changed_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,revision),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_food.units(organization_id,id));
ALTER TABLE anna_food.units ADD CONSTRAINT units_current_revision_fk FOREIGN KEY(organization_id,id,current_revision) REFERENCES anna_food.menu_revisions(organization_id,unit_id,revision) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE anna_food.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.units FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_food.menu_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.menu_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY units_tenant ON anna_food.units USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
CREATE POLICY revisions_tenant ON anna_food.menu_revisions USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON ALL TABLES IN SCHEMA anna_food FROM PUBLIC;
