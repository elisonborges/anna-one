-- Additive: existing Portal links remain valid and unchanged.
ALTER TABLE anna_barber.professional_portal_links
 ADD COLUMN access_mode text NOT NULL DEFAULT 'portal' CHECK(access_mode IN ('portal','direct')),
 ADD COLUMN contact_kind text CHECK(contact_kind IN ('email','phone')),
 ADD COLUMN invite_hash text CHECK(invite_hash ~ '^[0-9a-f]{64}$'),
 ADD COLUMN invite_expires_at timestamptz,
 ADD COLUMN session_hash text CHECK(session_hash ~ '^[0-9a-f]{64}$'),
 ADD COLUMN session_expires_at timestamptz,
 ADD CONSTRAINT barber_direct_access_shape CHECK(
 (access_mode='portal' AND contact_kind IS NULL AND invite_hash IS NULL AND invite_expires_at IS NULL AND session_hash IS NULL AND session_expires_at IS NULL)
 OR (access_mode='direct' AND contact_kind IS NOT NULL AND (invite_hash IS NULL)=(invite_expires_at IS NULL) AND (session_hash IS NULL)=(session_expires_at IS NULL) AND (invite_hash IS NULL OR session_hash IS NULL)));
CREATE UNIQUE INDEX barber_direct_invite_hash ON anna_barber.professional_portal_links(invite_hash) WHERE invite_hash IS NOT NULL;
CREATE UNIQUE INDEX barber_direct_session_hash ON anna_barber.professional_portal_links(session_hash) WHERE session_hash IS NOT NULL;
