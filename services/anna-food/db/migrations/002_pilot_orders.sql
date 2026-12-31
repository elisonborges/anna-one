-- FOOD-02 internal fictional order journal; no public customer access.
CREATE TABLE anna_food.pilot_orders(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,
 code text NOT NULL CHECK(code ~ '^[A-F0-9]{8}$'),
 menu_revision integer NOT NULL,service_day date NOT NULL,
 command jsonb NOT NULL CHECK(jsonb_typeof(command)='object' AND octet_length(command::text)<=30000),
 quote jsonb NOT NULL CHECK(jsonb_typeof(quote)='object' AND octet_length(quote::text)<=64000),
 status text NOT NULL DEFAULT 'received' CHECK(status IN('received','confirmed','preparing','ready','dispatched','delivered','canceled')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,id),UNIQUE(organization_id,unit_id,code),
 FOREIGN KEY(organization_id,unit_id,menu_revision) REFERENCES anna_food.menu_revisions(organization_id,unit_id,revision));
CREATE INDEX pilot_orders_day_lookup ON anna_food.pilot_orders(organization_id,unit_id,service_day,status);
CREATE TABLE anna_food.pilot_order_events(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,order_id uuid NOT NULL,version integer NOT NULL CHECK(version>0),
 status text NOT NULL CHECK(status IN('received','confirmed','preparing','ready','dispatched','delivered','canceled')),
 changed_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,order_id,version),
 FOREIGN KEY(organization_id,unit_id,order_id) REFERENCES anna_food.pilot_orders(organization_id,unit_id,id));
ALTER TABLE anna_food.pilot_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_orders FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_order_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_order_events FORCE ROW LEVEL SECURITY;
CREATE POLICY pilot_orders_tenant ON anna_food.pilot_orders USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
CREATE POLICY pilot_events_tenant ON anna_food.pilot_order_events USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON anna_food.pilot_orders,anna_food.pilot_order_events FROM PUBLIC;
