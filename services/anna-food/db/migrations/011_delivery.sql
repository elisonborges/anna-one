-- FOOD15: optional fictional courier assignment history, no geolocation.
CREATE TABLE anna_food.pilot_delivery_assignments(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,order_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
 request_id uuid NOT NULL,runner integer NOT NULL CHECK(runner BETWEEN 1 AND 99),created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,order_id,revision),UNIQUE(organization_id,unit_id,request_id),
 FOREIGN KEY(organization_id,unit_id,order_id) REFERENCES anna_food.pilot_orders(organization_id,unit_id,id));
ALTER TABLE anna_food.pilot_delivery_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_delivery_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY food_delivery_assignments_tenant ON anna_food.pilot_delivery_assignments USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON anna_food.pilot_delivery_assignments FROM PUBLIC;
