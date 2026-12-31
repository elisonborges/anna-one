-- Temporary table invitations and immutable submitted proposals. Never public.
CREATE TABLE anna_food.pilot_table_requests(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,comanda_id uuid NOT NULL,
 token_hash text NOT NULL CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 mode text NOT NULL CHECK(mode IN('approval','automatic')),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,
 command jsonb,quote jsonb,submitted_at timestamptz,rejected_at timestamptz,rejected_by uuid,
 PRIMARY KEY(organization_id,unit_id,id),UNIQUE(organization_id,token_hash),
 FOREIGN KEY(organization_id,unit_id,comanda_id) REFERENCES anna_food.pilot_comandas(organization_id,unit_id,id),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '30 minutes'),
 CHECK((command IS NULL)=(submitted_at IS NULL) AND (quote IS NULL)=(submitted_at IS NULL)),
 CHECK(command IS NULL OR (jsonb_typeof(command)='object' AND octet_length(command::text)<=30000)),
 CHECK(quote IS NULL OR (jsonb_typeof(quote)='object' AND octet_length(quote::text)<=64000)),
 CHECK((rejected_at IS NULL)=(rejected_by IS NULL)));
CREATE INDEX pilot_table_requests_comanda ON anna_food.pilot_table_requests(organization_id,unit_id,comanda_id,expires_at);
ALTER TABLE anna_food.pilot_table_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_food.pilot_table_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY food_table_requests_tenant ON anna_food.pilot_table_requests USING(organization_id::text=current_setting('anna_food.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_food.organization_id',true));
REVOKE ALL ON anna_food.pilot_table_requests FROM PUBLIC;
