-- Additive. Counter derived only from existing rework history; no production quantities are rewritten.
ALTER TABLE teamhub.production_entries ADD COLUMN IF NOT EXISTS rework_processed numeric(16,3) NOT NULL DEFAULT 0 CHECK(rework_processed>=0);
UPDATE teamhub.production_entries e SET rework_processed=COALESCE((
 SELECT SUM(r.approved+r.rejected) FROM teamhub.production_rework r
 WHERE r.entry_id=e.id AND r.organization_id=e.organization_id AND r.project_id=e.project_id
),0) WHERE e.rework_processed=0 AND EXISTS(
 SELECT 1 FROM teamhub.production_rework r WHERE r.entry_id=e.id AND r.organization_id=e.organization_id AND r.project_id=e.project_id
);
ALTER TABLE teamhub.production_rework ADD COLUMN IF NOT EXISTS client_request_id uuid;
ALTER TABLE teamhub.production_rework ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS production_rework_scope_entry ON teamhub.production_rework(organization_id,project_id,entry_id);
CREATE UNIQUE INDEX IF NOT EXISTS production_rework_request_unique ON teamhub.production_rework(organization_id,project_id,client_request_id) WHERE client_request_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS teamhub.production_quality_policy (
 organization_id uuid NOT NULL,
 project_id uuid NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 max_reject_pct numeric(5,2) CHECK(max_reject_pct BETWEEN 0 AND 100),
 max_rework_pct numeric(5,2) CHECK(max_rework_pct BETWEEN 0 AND 100),
 max_pending_days integer CHECK(max_pending_days BETWEEN 1 AND 365),
 updated_by_subject text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,project_id),
 FOREIGN KEY(project_id,organization_id) REFERENCES teamhub.projects(id,organization_id)
);
-- The database enforces the balance even if an older application instance is still serving.
CREATE OR REPLACE FUNCTION teamhub.claim_production_rework() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.approved+NEW.rejected<=0 THEN
  RAISE EXCEPTION 'Retrabalho sem quantidade' USING ERRCODE='23514';
 END IF;
 UPDATE teamhub.production_entries
 SET rework_processed=rework_processed+NEW.approved+NEW.rejected
 WHERE id=NEW.entry_id AND organization_id=NEW.organization_id AND project_id=NEW.project_id
   AND status='approved' AND rework_processed+NEW.approved+NEW.rejected<=quality_rework;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'Saldo de retrabalho insuficiente ou registro indisponível' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER production_rework_claim BEFORE INSERT ON teamhub.production_rework
FOR EACH ROW EXECUTE FUNCTION teamhub.claim_production_rework();
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='teamhub.production_entries'::regclass AND conname='production_rework_balance_limit') THEN
  ALTER TABLE teamhub.production_entries ADD CONSTRAINT production_rework_balance_limit
   CHECK(rework_processed<=COALESCE(quality_rework,0)) NOT VALID;
 END IF;
END;
$$;
