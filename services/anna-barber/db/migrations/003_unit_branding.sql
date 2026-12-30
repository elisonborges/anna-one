-- BAR-01 branding extension; additive and compatible with old clients.
ALTER TABLE anna_barber.units
 ADD COLUMN secondary_color text NOT NULL DEFAULT '#0C2646' CHECK(secondary_color ~ '^#[0-9A-Fa-f]{6}$'),
 ADD COLUMN instagram_url text NOT NULL DEFAULT '' CHECK(instagram_url='' OR instagram_url ~ '^https://www[.]instagram[.]com/[A-Za-z0-9._]{1,30}/$'),
 ADD COLUMN whatsapp_phone text NOT NULL DEFAULT '' CHECK(whatsapp_phone='' OR whatsapp_phone ~ '^55[1-9][0-9]{9,10}$'),
 ADD COLUMN logo_data text NOT NULL DEFAULT '' CHECK(logo_data='' OR (length(logo_data)<=32768 AND logo_data ~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$'));
