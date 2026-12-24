-- Read-only display bridge, no alterations to attendance/ticket tables.
CREATE TABLE IF NOT EXISTS flow_display_screen_links (
 institution_id uuid NOT NULL,
 channel_id uuid NOT NULL,
 screen_id uuid NOT NULL,
 panel_id bigint NOT NULL REFERENCES flow_signage_profiles(id),
 proof_hash char(64) NOT NULL CHECK (proof_hash ~ '^[a-f0-9]{64}$'),
 enabled boolean NOT NULL DEFAULT false,
 changed_by uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(institution_id,channel_id,screen_id)
);
