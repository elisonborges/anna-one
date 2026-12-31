-- FOOD-04: immutable pilot table sessions and links; no payment or fiscal operations.
CREATE TABLE anna_food.pilot_comandas(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,
 table_number integer NOT NULL CHECK(table_number BETWEEN 1 AND 999),
 opened_by uuid NOT NULL,opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 closed_by uuid,closed_at timestamptz,
 PRIMARY KEY(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_food.units(organization_id,id),
 CHECK((closed_at IS NULL)=(closed_by IS NULL)),
 CHECK(closed_at IS NULL OR closed_at>=opened_at));
CREATE UNIQUE INDEX pilot_comandas_one_open ON anna_food.pilot_comandas(organization_id,unit_id,table_number) WHERE closed_at IS NULL;
ALTER TABLE anna_food.pilot_orders ADD COLUMN comanda_id uuid;
ALTER TABLE anna_food.pilot_orders ADD FOREIGN KEY(organization_id,unit_id,comanda_id) REFERENCES anna_food.pilot_comandas(organization_id,unit_id,id);
CREATE INDEX pilot_orders_comanda ON anna_food.pilot_orders(organization_id,unit_id,comanda_id);
ALTER TABLE anna_food.pilot_comandas ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_comandas FORCE ROW LEVEL SECURITY;
CREATE POLICY pilot_comandas_tenant ON anna_food.pilot_comandas USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON anna_food.pilot_comandas FROM PUBLIC;
