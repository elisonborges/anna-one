-- FOOD-08: append-only simulated payment reconciliation. No charges or fiscal records.
CREATE TABLE anna_food.pilot_payment_events(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,
 order_id uuid,comanda_id uuid,
 kind text NOT NULL CHECK(kind IN('receipt','reversal')),
 method text NOT NULL CHECK(method IN('cash','pix','debit','credit','other')),
 amount_cents bigint NOT NULL CHECK(amount_cents>0 AND amount_cents<=1000000000),
 reverses_id uuid,created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,id),
 CHECK((order_id IS NOT NULL)<>(comanda_id IS NOT NULL)),
 CHECK((kind='reversal')=(reverses_id IS NOT NULL)),
 FOREIGN KEY(organization_id,unit_id,order_id) REFERENCES anna_food.pilot_orders(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,comanda_id) REFERENCES anna_food.pilot_comandas(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,reverses_id) REFERENCES anna_food.pilot_payment_events(organization_id,unit_id,id));
CREATE UNIQUE INDEX pilot_payment_single_reversal ON anna_food.pilot_payment_events(organization_id,unit_id,reverses_id) WHERE reverses_id IS NOT NULL;
CREATE INDEX pilot_payment_order_idx ON anna_food.pilot_payment_events(organization_id,unit_id,order_id);
CREATE INDEX pilot_payment_comanda_idx ON anna_food.pilot_payment_events(organization_id,unit_id,comanda_id);
ALTER TABLE anna_food.pilot_payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_payment_events FORCE ROW LEVEL SECURITY;
CREATE POLICY pilot_payment_tenant ON anna_food.pilot_payment_events USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON anna_food.pilot_payment_events FROM PUBLIC;
