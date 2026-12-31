-- AnnA Auto: fictitious Master-only pilot. Customers are references, not Commerce customer records.
CREATE SCHEMA anna_auto;
REVOKE ALL ON SCHEMA anna_auto FROM PUBLIC;
CREATE TABLE anna_auto.units(
 organization_id uuid NOT NULL,id uuid NOT NULL,name text NOT NULL CHECK(name ILIKE '%fictícia%' AND length(name)<=80),profile text NOT NULL CHECK(profile IN('workshop','parts','tire','mixed','fleet')),boxes integer NOT NULL CHECK(boxes BETWEEN 1 AND 8),active boolean NOT NULL DEFAULT false,public_enabled boolean NOT NULL DEFAULT false CHECK(NOT public_enabled),version integer NOT NULL DEFAULT 1 CHECK(version>0),created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,name));
CREATE TABLE anna_auto.unit_events(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,version integer NOT NULL,active boolean NOT NULL,actor uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(organization_id,unit_id,version),FOREIGN KEY(organization_id,unit_id) REFERENCES anna_auto.units(organization_id,id));
CREATE TABLE anna_auto.pilot_customers(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,label text NOT NULL CHECK(label ILIKE 'Cliente fictício %' AND length(label)<=80),kind text NOT NULL CHECK(kind IN('person','company','public_body')),created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(organization_id,unit_id,id),UNIQUE(organization_id,unit_id,label),FOREIGN KEY(organization_id,unit_id) REFERENCES anna_auto.units(organization_id,id));
CREATE TABLE anna_auto.pilot_fleets(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,customer_id uuid NOT NULL,label text NOT NULL CHECK(label ILIKE 'Frota fictícia %' AND length(label)<=80),cost_center text NOT NULL CHECK(length(cost_center)<=30),created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(organization_id,unit_id,id),UNIQUE(organization_id,unit_id,id,customer_id),UNIQUE(organization_id,unit_id,label),FOREIGN KEY(organization_id,unit_id,customer_id) REFERENCES anna_auto.pilot_customers(organization_id,unit_id,id));
CREATE TABLE anna_auto.pilot_vehicles(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,customer_id uuid NOT NULL,fleet_id uuid,plate text NOT NULL CHECK(plate ~ '^TESTE-[0-9]{4}$'),vehicle_type text NOT NULL CHECK(vehicle_type IN('car','motorcycle','utility','truck','other')),brand text NOT NULL CHECK(length(brand) BETWEEN 1 AND 50),model text NOT NULL CHECK(length(model) BETWEEN 1 AND 60),model_year integer NOT NULL CHECK(model_year BETWEEN 1900 AND 2100),odometer integer NOT NULL CHECK(odometer BETWEEN 0 AND 3000000),created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(organization_id,unit_id,id),UNIQUE(organization_id,unit_id,plate),FOREIGN KEY(organization_id,unit_id,customer_id) REFERENCES anna_auto.pilot_customers(organization_id,unit_id,id),FOREIGN KEY(organization_id,unit_id,fleet_id,customer_id) REFERENCES anna_auto.pilot_fleets(organization_id,unit_id,id,customer_id));
CREATE TABLE anna_auto.pilot_appointments(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,vehicle_id uuid NOT NULL,service_day date NOT NULL,start_minute integer NOT NULL,end_minute integer NOT NULL,box integer NOT NULL CHECK(box BETWEEN 1 AND 8),category text NOT NULL CHECK(category IN('evaluation','preventive','tires','electrical','parts','other')),status text NOT NULL DEFAULT 'scheduled' CHECK(status IN('scheduled','canceled','arrived')),version integer NOT NULL DEFAULT 1,created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(organization_id,unit_id,id),FOREIGN KEY(organization_id,unit_id,vehicle_id) REFERENCES anna_auto.pilot_vehicles(organization_id,unit_id,id),CHECK(start_minute>=480 AND end_minute<=1080 AND end_minute-start_minute BETWEEN 30 AND 180 AND start_minute%15=0 AND end_minute%15=0));
CREATE INDEX auto_agenda ON anna_auto.pilot_appointments(organization_id,unit_id,service_day,box,status,start_minute);
CREATE TABLE anna_auto.pilot_appointment_events(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,appointment_id uuid NOT NULL,version integer NOT NULL,status text NOT NULL CHECK(status IN('scheduled','canceled','arrived')),actor uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(organization_id,unit_id,appointment_id,version),FOREIGN KEY(organization_id,unit_id,appointment_id) REFERENCES anna_auto.pilot_appointments(organization_id,unit_id,id));
CREATE TABLE anna_auto.pilot_intakes(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,vehicle_id uuid NOT NULL,appointment_id uuid,code text NOT NULL CHECK(code ~ '^AU-[A-F0-9]{8}$'),odometer integer NOT NULL CHECK(odometer BETWEEN 0 AND 3000000),category text NOT NULL CHECK(category IN('evaluation','preventive','tires','electrical','parts','other')),checklist jsonb NOT NULL CHECK(jsonb_typeof(checklist)='object'),created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,id),UNIQUE(organization_id,unit_id,code),UNIQUE(organization_id,unit_id,appointment_id),FOREIGN KEY(organization_id,unit_id,vehicle_id) REFERENCES anna_auto.pilot_vehicles(organization_id,unit_id,id),FOREIGN KEY(organization_id,unit_id,appointment_id) REFERENCES anna_auto.pilot_appointments(organization_id,unit_id,id));
ALTER TABLE anna_auto.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.units FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.units USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.unit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.unit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.unit_events USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.pilot_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_customers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_customers USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.pilot_fleets ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_fleets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_fleets USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.pilot_vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_vehicles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_vehicles USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.pilot_appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_appointments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_appointments USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.pilot_appointment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_appointment_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_appointment_events USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
ALTER TABLE anna_auto.pilot_intakes ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_intakes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_intakes USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON ALL TABLES IN SCHEMA anna_auto FROM PUBLIC;
