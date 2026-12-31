-- FOOD-05: append-only cost and recipe revisions; fictional production plan snapshots.
CREATE TABLE anna_food.pilot_recipe_revisions(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
 menu_revision integer NOT NULL,document jsonb NOT NULL CHECK(jsonb_typeof(document)='object' AND octet_length(document::text)<=50000),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,revision),
 FOREIGN KEY(organization_id,unit_id,menu_revision) REFERENCES anna_food.menu_revisions(organization_id,unit_id,revision));
CREATE TABLE anna_food.pilot_production_plans(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,recipe_revision integer NOT NULL,
 command jsonb NOT NULL CHECK(jsonb_typeof(command)='object' AND octet_length(command::text)<=5000),
 projection jsonb NOT NULL CHECK(jsonb_typeof(projection)='object' AND octet_length(projection::text)<=50000),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 produced_qty integer,discarded_qty integer,completed_by uuid,completed_at timestamptz,
 PRIMARY KEY(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,recipe_revision) REFERENCES anna_food.pilot_recipe_revisions(organization_id,unit_id,revision),
 CHECK((completed_at IS NULL AND produced_qty IS NULL AND discarded_qty IS NULL AND completed_by IS NULL) OR (completed_at IS NOT NULL AND produced_qty BETWEEN 0 AND 10000 AND discarded_qty BETWEEN 0 AND produced_qty AND completed_by IS NOT NULL AND completed_at>=created_at)));
ALTER TABLE anna_food.pilot_recipe_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_recipe_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_production_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_production_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY food_recipe_tenant ON anna_food.pilot_recipe_revisions USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
CREATE POLICY food_production_tenant ON anna_food.pilot_production_plans USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON anna_food.pilot_recipe_revisions,anna_food.pilot_production_plans FROM PUBLIC;
