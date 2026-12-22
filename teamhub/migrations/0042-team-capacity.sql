-- Additive; existing estimates and capacity remain unknown until explicitly configured.
ALTER TABLE teamhub.tasks ADD COLUMN IF NOT EXISTS estimated_minutes integer CHECK(estimated_minutes BETWEEN 1 AND 60000);
ALTER TABLE teamhub.subtasks ADD COLUMN IF NOT EXISTS estimated_minutes integer CHECK(estimated_minutes BETWEEN 1 AND 60000);
CREATE TABLE IF NOT EXISTS teamhub.member_capacity (
 organization_id uuid NOT NULL,
 auth_subject text NOT NULL,
 weekly_minutes integer CHECK(weekly_minutes BETWEEN 0 AND 10080),
 updated_by_subject text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,auth_subject),
 FOREIGN KEY(organization_id,auth_subject) REFERENCES teamhub.memberships(organization_id,auth_subject)
);
