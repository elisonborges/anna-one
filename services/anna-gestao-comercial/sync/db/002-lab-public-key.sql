-- Additive, isolated laboratory only. Restricted service may retrieve ONE public key.
BEGIN;
CREATE OR REPLACE FUNCTION anna_commerce_sync_lab.key_for_verified_service(p_org text,p_store text,p_instance uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_sync_lab AS $fn$
 SELECT encode(i.public_key,'hex') FROM anna_commerce_sync_lab.installations i WHERE i.organization=p_org AND i.store=p_store AND i.instance=p_instance AND i.active AND p_org ~ '^lab-[a-z0-9-]{1,40}$' AND p_store ~ '^lab-[a-z0-9-]{1,40}$'
$fn$;
REVOKE ALL ON FUNCTION anna_commerce_sync_lab.key_for_verified_service(text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_commerce_sync_lab.key_for_verified_service(text,text,uuid) TO anna_commerce_lab_ingest;
COMMIT;
