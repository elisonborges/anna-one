-- Isolated candidate. Separate read-only service role; no direct table access.
BEGIN;
CREATE ROLE anna_commerce_guia_reader NOLOGIN;
GRANT USAGE ON SCHEMA anna_commerce_guia_link TO anna_commerce_guia_reader;
CREATE TABLE anna_commerce_guia_link.guide_commands(
 organization uuid NOT NULL,store uuid NOT NULL,instance uuid NOT NULL,owner_actor uuid NOT NULL,
 local_revision integer NOT NULL CHECK(local_revision>0),central_revision integer NOT NULL CHECK(central_revision>0),
 PRIMARY KEY(organization,store,instance,local_revision),
 FOREIGN KEY(organization,store,instance) REFERENCES anna_commerce_guia_link.pilots
);
REVOKE ALL ON anna_commerce_guia_link.guide_commands FROM PUBLIC,anna_commerce_guia_master,anna_commerce_guia_consent,anna_commerce_guia_reader;
CREATE FUNCTION anna_commerce_guia_link.guide_owner_consent(o uuid,s uuid,i uuid,actor uuid,local_rev integer,expected integer,listing uuid,listing_rev integer,profile text,public_alias text,fpr text,expires bigint,approved boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_guia_link AS $fn$
DECLARE previous integer; result integer;
BEGIN
 PERFORM anna_commerce_guia_link.lock_scope(o,s,i,actor,false);
 SELECT coalesce(max(local_revision),0) INTO previous FROM anna_commerce_guia_link.guide_commands WHERE organization=o AND store=s AND instance=i;
 IF local_rev IS NULL OR local_rev<=previous THEN RAISE EXCEPTION 'stale_guide_command'; END IF;
 result=anna_commerce_guia_link.owner_consent(o,s,i,actor,expected,listing,listing_rev,profile,public_alias,fpr,expires,approved);
 INSERT INTO anna_commerce_guia_link.guide_commands VALUES(o,s,i,actor,local_rev,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION anna_commerce_guia_link.owner_consent(uuid,uuid,uuid,uuid,integer,uuid,integer,text,text,text,bigint,boolean) FROM anna_commerce_guia_consent;
REVOKE ALL ON FUNCTION anna_commerce_guia_link.guide_owner_consent(uuid,uuid,uuid,uuid,integer,integer,uuid,integer,text,text,text,bigint,boolean) FROM PUBLIC,anna_commerce_guia_master,anna_commerce_guia_consent,anna_commerce_guia_reader;
GRANT EXECUTE ON FUNCTION anna_commerce_guia_link.guide_owner_consent(uuid,uuid,uuid,uuid,integer,integer,uuid,integer,text,text,text,bigint,boolean) TO anna_commerce_guia_consent;
CREATE FUNCTION anna_commerce_guia_link.guide_status(o uuid,s uuid,i uuid,owner_id uuid,listing uuid,listing_rev integer,profile text,binding uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_guia_link AS $fn$
DECLARE master_id uuid; c anna_commerce_guia_link.consent%ROWTYPE; result jsonb;
BEGIN
 PERFORM anna_commerce_guia_link.lock_scope(o,s,i,owner_id,false);
 SELECT * INTO c FROM anna_commerce_guia_link.consent WHERE organization=o AND store=s AND instance=i;
 IF NOT FOUND OR c.owner_actor IS DISTINCT FROM owner_id OR NOT c.approved OR c.listing_id IS DISTINCT FROM listing OR c.listing_revision IS DISTINCT FROM listing_rev OR c.profile_hash IS DISTINCT FROM profile THEN RETURN NULL; END IF;
 SELECT responsible INTO master_id FROM anna_commerce_provisioning.installations WHERE organization=o AND store=s AND instance=i;
 result=anna_commerce_guia_link.master_action(o,s,i,master_id,'status',jsonb_build_object('challengeId',binding,'listingId',listing,'listingRevision',listing_rev,'publicProfileHash',profile));
 RETURN result;
EXCEPTION WHEN raise_exception THEN RETURN NULL;
END $fn$;
CREATE FUNCTION anna_commerce_guia_link.guide_consent_revision(o uuid,s uuid,i uuid,owner_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_guia_link AS $fn$
DECLARE c anna_commerce_guia_link.consent%ROWTYPE;
BEGIN
 PERFORM anna_commerce_guia_link.lock_scope(o,s,i,owner_id,false);
 IF owner_id=(SELECT responsible FROM anna_commerce_provisioning.installations WHERE organization=o AND store=s AND instance=i) THEN RAISE EXCEPTION 'independent_owner_required'; END IF;
 SELECT * INTO c FROM anna_commerce_guia_link.consent WHERE organization=o AND store=s AND instance=i;
 IF FOUND AND c.owner_actor IS DISTINCT FROM owner_id THEN RAISE EXCEPTION 'consent_owner_conflict'; END IF;
 RETURN coalesce(c.revision,0);
END $fn$;
REVOKE ALL ON FUNCTION anna_commerce_guia_link.guide_status(uuid,uuid,uuid,uuid,uuid,integer,text,uuid),anna_commerce_guia_link.guide_consent_revision(uuid,uuid,uuid,uuid) FROM PUBLIC,anna_commerce_guia_master,anna_commerce_guia_consent,anna_commerce_guia_reader;
GRANT EXECUTE ON FUNCTION anna_commerce_guia_link.guide_status(uuid,uuid,uuid,uuid,uuid,integer,text,uuid) TO anna_commerce_guia_reader;
GRANT EXECUTE ON FUNCTION anna_commerce_guia_link.guide_consent_revision(uuid,uuid,uuid,uuid) TO anna_commerce_guia_consent;
COMMIT;
