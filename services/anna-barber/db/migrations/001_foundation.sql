-- BAR-00, schema-only prototype for isolated database tests. No grants to user/browsers.
-- Apply only after Neon branch validation and separate provisioning review.
BEGIN;
CREATE SCHEMA anna_barber;
REVOKE ALL ON SCHEMA anna_barber FROM PUBLIC;
CREATE TABLE anna_barber.units (
  organization_id uuid NOT NULL,
  id uuid NOT NULL,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  display_name text NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  timezone text NOT NULL DEFAULT 'America/Sao_Paulo',
  active boolean NOT NULL DEFAULT true,
  public_enabled boolean NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id,id),UNIQUE(slug)
);
CREATE TABLE anna_barber.professionals (
  organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,
  display_name text NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 120),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY(organization_id,unit_id,id),
  FOREIGN KEY(organization_id,unit_id) REFERENCES anna_barber.units(organization_id,id)
);
CREATE TABLE anna_barber.services (
  organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,
  title text NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 120),
  price_cents integer NOT NULL CHECK(price_cents BETWEEN 0 AND 100000000),
  duration_minutes smallint NOT NULL CHECK(duration_minutes BETWEEN 1 AND 480),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY(organization_id,unit_id,id),
  FOREIGN KEY(organization_id,unit_id) REFERENCES anna_barber.units(organization_id,id)
);
CREATE TABLE anna_barber.professional_services (
  organization_id uuid NOT NULL,unit_id uuid NOT NULL,professional_id uuid NOT NULL,service_id uuid NOT NULL,
  price_override_cents integer CHECK(price_override_cents BETWEEN 0 AND 100000000),
  duration_override_minutes smallint CHECK(duration_override_minutes BETWEEN 1 AND 480),
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY(organization_id,unit_id,professional_id,service_id),
  FOREIGN KEY(organization_id,unit_id,professional_id) REFERENCES anna_barber.professionals(organization_id,unit_id,id),
  FOREIGN KEY(organization_id,unit_id,service_id) REFERENCES anna_barber.services(organization_id,unit_id,id)
);
CREATE TABLE anna_barber.working_hours (
  organization_id uuid NOT NULL,unit_id uuid NOT NULL,professional_id uuid NOT NULL,
  weekday smallint NOT NULL CHECK(weekday BETWEEN 0 AND 6),
  start_minute smallint NOT NULL CHECK(start_minute BETWEEN 0 AND 1439),
  end_minute smallint NOT NULL CHECK(end_minute BETWEEN 1 AND 1440 AND end_minute>start_minute),
  PRIMARY KEY(organization_id,unit_id,professional_id,weekday,start_minute),
  FOREIGN KEY(organization_id,unit_id,professional_id) REFERENCES anna_barber.professionals(organization_id,unit_id,id)
);
-- Scope set transaction-locally by a trusted backend after central authorization.
-- RLS is defense in depth, not the identity provider; do not grant direct SQL to clients.
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['units','professionals','services','professional_services','working_hours'] LOOP
  EXECUTE format('ALTER TABLE anna_barber.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE anna_barber.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('CREATE POLICY tenant_scope ON anna_barber.%I USING (organization_id::text = current_setting(''anna_barber.organization_id'',true)) WITH CHECK (organization_id::text = current_setting(''anna_barber.organization_id'',true))',tbl);
  EXECUTE format('REVOKE ALL ON anna_barber.%I FROM PUBLIC',tbl);
 END LOOP;
END $$;
COMMIT;
