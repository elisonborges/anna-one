-- FOOD14: optional local management ledger for fictional ingredients. No automatic movement.
CREATE TABLE anna_food.pilot_ingredient_movements(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,ingredient_id text NOT NULL CHECK(ingredient_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
 measurement text NOT NULL CHECK(measurement IN('g','ml','un')),recipe_revision integer NOT NULL,
 kind text NOT NULL CHECK(kind IN('receipt','count','production')),delta bigint NOT NULL CHECK(delta BETWEEN -10000000000 AND 10000000000),
 counted_qty bigint,plan_id uuid,minimum_qty bigint CHECK(minimum_qty BETWEEN 0 AND 10000000000),created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,id,ingredient_id),
 FOREIGN KEY(organization_id,unit_id,recipe_revision) REFERENCES anna_food.pilot_recipe_revisions(organization_id,unit_id,revision),
 FOREIGN KEY(organization_id,unit_id,plan_id) REFERENCES anna_food.pilot_production_plans(organization_id,unit_id,id),
 CHECK((kind='count')=(counted_qty IS NOT NULL)),CHECK(counted_qty IS NULL OR counted_qty BETWEEN 0 AND 10000000000),
 CHECK((kind='production')=(plan_id IS NOT NULL)),CHECK(kind<>'receipt' OR delta>0),CHECK(kind<>'production' OR delta<0));
CREATE UNIQUE INDEX food_ingredient_plan_once ON anna_food.pilot_ingredient_movements(organization_id,unit_id,plan_id,ingredient_id) WHERE plan_id IS NOT NULL;
CREATE INDEX food_ingredient_lookup ON anna_food.pilot_ingredient_movements(organization_id,unit_id,ingredient_id,measurement);
ALTER TABLE anna_food.pilot_ingredient_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_ingredient_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY food_ingredient_movements_tenant ON anna_food.pilot_ingredient_movements USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON anna_food.pilot_ingredient_movements FROM PUBLIC;
