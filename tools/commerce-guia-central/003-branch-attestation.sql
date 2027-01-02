-- Apply only to the isolated Commerce homologation branch. No rows are seeded.
BEGIN;
CREATE TABLE anna_commerce_guia_link.qa_attestation (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 marker uuid NOT NULL
);
REVOKE ALL ON anna_commerce_guia_link.qa_attestation FROM PUBLIC;
CREATE FUNCTION anna_commerce_guia_link.qa_verify(expected uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_guia_link AS $$
 SELECT EXISTS(SELECT 1 FROM anna_commerce_guia_link.qa_attestation WHERE singleton AND marker=expected)
$$;
REVOKE ALL ON FUNCTION anna_commerce_guia_link.qa_verify(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_commerce_guia_link.qa_verify(uuid) TO anna_commerce_guia_master,anna_commerce_guia_consent,anna_commerce_guia_reader;
COMMIT;
