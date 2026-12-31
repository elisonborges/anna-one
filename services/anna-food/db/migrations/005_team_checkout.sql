-- FOOD-04 phase 2: team permissions and account split snapshots; no settlement.
CREATE TABLE anna_food.pilot_team_grants(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,subject_id uuid NOT NULL,
 role text NOT NULL CHECK(role IN('waiter','kitchen','cashier')),
 granted_by uuid NOT NULL,granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,revoked_at timestamptz,
 PRIMARY KEY(organization_id,unit_id,subject_id,granted_at),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_food.units(organization_id,id),
 CHECK(expires_at>granted_at AND expires_at<=granted_at+interval '8 hours'),
 CHECK(revoked_at IS NULL OR revoked_at>=granted_at));
CREATE INDEX pilot_team_lookup ON anna_food.pilot_team_grants(organization_id,subject_id,unit_id,expires_at);
CREATE TABLE anna_food.pilot_account_splits(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,comanda_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
 request_id uuid NOT NULL,mode text NOT NULL CHECK(mode IN('equal','custom')),
 total_cents bigint NOT NULL CHECK(total_cents>0),
 amounts jsonb NOT NULL CHECK(jsonb_typeof(amounts)='array' AND jsonb_array_length(amounts) BETWEEN 1 AND 20),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,comanda_id,revision),
 UNIQUE(organization_id,unit_id,request_id),
 FOREIGN KEY(organization_id,unit_id,comanda_id) REFERENCES anna_food.pilot_comandas(organization_id,unit_id,id));
ALTER TABLE anna_food.pilot_team_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_team_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_account_splits ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_account_splits FORCE ROW LEVEL SECURITY;
CREATE POLICY pilot_team_tenant ON anna_food.pilot_team_grants USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
CREATE POLICY pilot_split_tenant ON anna_food.pilot_account_splits USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON anna_food.pilot_team_grants,anna_food.pilot_account_splits FROM PUBLIC;
