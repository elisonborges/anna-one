-- Registro de impedimentos separado dos lançamentos de quantidade.
-- Não altera totais, metas ou registros existentes.
CREATE TABLE IF NOT EXISTS teamhub.production_blockers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES teamhub.organizations(id),
 project_id uuid NOT NULL,
 author_subject text NOT NULL,
 operational_date date NOT NULL,
 reason text NOT NULL CHECK (reason IN ('material','energy','machine','other')),
 description text NOT NULL DEFAULT '' CHECK (char_length(description)<=1000),
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT production_blockers_project_fk FOREIGN KEY (project_id) REFERENCES teamhub.projects(id)
);
CREATE INDEX IF NOT EXISTS production_blockers_by_card
 ON teamhub.production_blockers(organization_id,project_id,created_at DESC);
