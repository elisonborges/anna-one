-- Additive: private reusable templates and scoped recurrence rules.
CREATE TABLE IF NOT EXISTS teamhub.project_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES teamhub.organizations(id),
 source_project_id uuid NOT NULL,
 name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 100),
 task_specs jsonb NOT NULL CHECK (jsonb_typeof(task_specs)='array' AND jsonb_array_length(task_specs) BETWEEN 1 AND 200),
 created_by_subject text NOT NULL,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(source_project_id,organization_id) REFERENCES teamhub.projects(id,organization_id)
);
CREATE INDEX IF NOT EXISTS project_templates_scope ON teamhub.project_templates(organization_id,created_by_subject,active);
CREATE TABLE IF NOT EXISTS teamhub.task_recurrences (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 project_id uuid NOT NULL,
 source_task_id uuid NOT NULL REFERENCES teamhub.tasks(id),
 frequency text NOT NULL CHECK(frequency IN ('daily','weekly','monthly')),
 anchor_date date NOT NULL,
 next_date date NOT NULL,
 active boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 authorized_by_subject text NOT NULL,
 last_generated_at timestamptz,
 last_checked_at timestamptz,
 last_result text NOT NULL DEFAULT 'waiting' CHECK(last_result IN ('waiting','generated','blocked','unavailable')),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,project_id,source_task_id),
 FOREIGN KEY(project_id,organization_id) REFERENCES teamhub.projects(id,organization_id)
);
CREATE INDEX IF NOT EXISTS task_recurrences_due ON teamhub.task_recurrences(next_date) WHERE active;
CREATE TABLE IF NOT EXISTS teamhub.recurrence_occurrences (
 recurrence_id uuid NOT NULL REFERENCES teamhub.task_recurrences(id),
 scheduled_date date NOT NULL,
 task_id uuid NOT NULL REFERENCES teamhub.tasks(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(recurrence_id,scheduled_date)
);
