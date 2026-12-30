-- BAR-01: additive only. Existing rows are preserved; no public booking or release.
ALTER TABLE anna_barber.units ADD COLUMN description text NOT NULL DEFAULT '' CHECK(length(description)<=300), ADD COLUMN accent_color text NOT NULL DEFAULT '#198DFF' CHECK(accent_color ~ '^#[0-9A-Fa-f]{6}$'), ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK(revision>0);
ALTER TABLE anna_barber.professionals ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK(revision>0);
ALTER TABLE anna_barber.services ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK(revision>0);
ALTER TABLE anna_barber.professional_services ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK(revision>0);
ALTER TABLE anna_barber.working_hours ADD COLUMN break_start_minute smallint, ADD COLUMN break_end_minute smallint, ADD COLUMN active boolean NOT NULL DEFAULT true, ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK(revision>0), ADD CONSTRAINT break_inside_shift CHECK((break_start_minute IS NULL AND break_end_minute IS NULL) OR (break_start_minute IS NOT NULL AND break_end_minute IS NOT NULL AND start_minute<break_start_minute AND break_start_minute<break_end_minute AND break_end_minute<end_minute)), ADD CONSTRAINT one_shift_per_day UNIQUE(organization_id,unit_id,professional_id,weekday);
CREATE INDEX barber_professional_list ON anna_barber.professionals(organization_id,unit_id,active,display_name);
CREATE INDEX barber_service_list ON anna_barber.services(organization_id,unit_id,active,title);
