-- Isolated homologation only. No password or network login enabled.
BEGIN;
CREATE ROLE anna_guia_qa_master_login NOLOGIN NOCREATEDB NOCREATEROLE NOSUPERUSER INHERIT;
CREATE ROLE anna_guia_qa_consent_login NOLOGIN NOCREATEDB NOCREATEROLE NOSUPERUSER INHERIT;
CREATE ROLE anna_guia_qa_reader_login NOLOGIN NOCREATEDB NOCREATEROLE NOSUPERUSER INHERIT;
GRANT anna_commerce_guia_master TO anna_guia_qa_master_login WITH INHERIT TRUE, SET FALSE;
GRANT anna_commerce_guia_consent TO anna_guia_qa_consent_login WITH INHERIT TRUE, SET FALSE;
GRANT anna_commerce_guia_reader TO anna_guia_qa_reader_login WITH INHERIT TRUE, SET FALSE;
COMMIT;
