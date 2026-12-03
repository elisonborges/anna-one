-- AnnA Nexus v0.1.70 — vínculo institucional do convite, isolado por organização.
-- Não altera memberships existentes nem inventa vínculos no Portal AnnA One.
ALTER TABLE teamhub.invitations
  ADD COLUMN IF NOT EXISTS inviter_institution_id uuid,
  ADD COLUMN IF NOT EXISTS inviter_institution_name text;

CREATE TABLE IF NOT EXISTS teamhub.employee_institution_links (
  organization_id uuid NOT NULL REFERENCES teamhub.organizations(id),
  auth_subject text NOT NULL,
  institution_id uuid NOT NULL,
  institution_name text NOT NULL,
  invited_by_subject text NOT NULL,
  invitation_id uuid NOT NULL REFERENCES teamhub.invitations(id),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, auth_subject, institution_id)
);
CREATE INDEX IF NOT EXISTS employee_institution_links_by_inviter
  ON teamhub.employee_institution_links(organization_id,invited_by_subject);
