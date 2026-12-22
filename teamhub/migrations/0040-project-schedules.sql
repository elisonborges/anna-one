-- Additive, backward-compatible project planning; no existing rows rewritten.
CREATE TABLE IF NOT EXISTS teamhub.project_schedules (
 organization_id uuid NOT NULL,
 project_id uuid NOT NULL,
 revision integer NOT NULL CHECK (revision > 0),
 plan jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(plan) = 'array' AND jsonb_array_length(plan) <= 200),
 updated_by_subject text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (organization_id, project_id),
 FOREIGN KEY (project_id, organization_id) REFERENCES teamhub.projects(id, organization_id)
);
