-- 073: G4 canais comerciais e atribuição explícita de propostas.
BEGIN;
ALTER TABLE business.proposals ADD CONSTRAINT proposals_tenant_seller_id_unique UNIQUE(tenant_id,seller_id,id);
CREATE TABLE business.commercial_channels(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL,company_id uuid NOT NULL,
 code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9._-]{0,39}$'),name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 150),
 kind text NOT NULL CHECK(kind IN ('direct','partner','retail','digital','marketplace','other')),
 operation_id uuid NOT NULL,created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,company_id) REFERENCES business.companies(tenant_id,party_id),
 UNIQUE(tenant_id,company_id,id),UNIQUE(tenant_id,company_id,code),UNIQUE(tenant_id,operation_id));
CREATE TABLE business.commercial_attributions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid NOT NULL,company_id uuid NOT NULL,proposal_id uuid NOT NULL,channel_id uuid NOT NULL,campaign_id uuid,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 200),operation_id uuid NOT NULL,created_by uuid NOT NULL REFERENCES public.app_users(id),created_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz,revoked_by uuid REFERENCES public.app_users(id),revoke_reason text,revoke_op uuid,
 FOREIGN KEY(tenant_id,company_id,proposal_id) REFERENCES business.proposals(tenant_id,seller_id,id),
 FOREIGN KEY(tenant_id,company_id,channel_id) REFERENCES business.commercial_channels(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,campaign_id) REFERENCES business.marketing_campaigns(tenant_id,company_id,id),
 UNIQUE(tenant_id,operation_id),UNIQUE(tenant_id,revoke_op),
 CHECK((revoked_at IS NULL AND revoked_by IS NULL AND revoke_reason IS NULL AND revoke_op IS NULL) OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND revoke_reason IS NOT NULL AND length(btrim(revoke_reason)) BETWEEN 1 AND 200 AND revoke_op IS NOT NULL)));
CREATE UNIQUE INDEX commercial_attribution_active ON business.commercial_attributions(tenant_id,proposal_id) WHERE revoked_at IS NULL;
ALTER TABLE business.commercial_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.commercial_channels FORCE ROW LEVEL SECURITY;
CREATE POLICY commercial_channels_read ON business.commercial_channels FOR SELECT USING(business.hr_admin(tenant_id));
CREATE POLICY commercial_channels_write ON business.commercial_channels FOR INSERT WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true));
REVOKE ALL ON business.commercial_channels FROM PUBLIC,anna_business_runtime;
GRANT SELECT,INSERT ON business.commercial_channels TO anna_business_runtime;
ALTER TABLE business.commercial_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE business.commercial_attributions FORCE ROW LEVEL SECURITY;
CREATE POLICY commercial_attributions_read ON business.commercial_attributions FOR SELECT USING(business.hr_admin(tenant_id));
CREATE POLICY commercial_attributions_write ON business.commercial_attributions FOR INSERT WITH CHECK(business.hr_admin(tenant_id) AND created_by::text=current_setting('anna.actor_id',true) AND revoked_at IS NULL);
REVOKE ALL ON business.commercial_attributions FROM PUBLIC,anna_business_runtime;
GRANT SELECT,INSERT ON business.commercial_attributions TO anna_business_runtime;
CREATE POLICY commercial_attribution_revoke ON business.commercial_attributions FOR UPDATE USING(business.hr_admin(tenant_id) AND revoked_at IS NULL) WITH CHECK(business.hr_admin(tenant_id) AND revoked_at IS NOT NULL AND revoked_by::text=current_setting('anna.actor_id',true));
GRANT UPDATE(revoked_at,revoked_by,revoke_reason,revoke_op) ON business.commercial_attributions TO anna_business_runtime;
COMMIT;
