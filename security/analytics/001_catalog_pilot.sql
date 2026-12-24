-- Catalog only: Master pilot. No institution or user entitlement is activated.
INSERT INTO public.modules(code,name,status)
VALUES('anna-analytics','AnnA Analytics','planned')
ON CONFLICT (code) DO NOTHING;
