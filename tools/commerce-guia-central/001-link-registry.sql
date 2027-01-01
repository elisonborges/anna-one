-- Candidate migration for isolated homologation only. Do not apply to production.
BEGIN;
CREATE SCHEMA anna_commerce_guia_link;
REVOKE ALL ON SCHEMA anna_commerce_guia_link FROM PUBLIC;
DO $roles$ BEGIN
 CREATE ROLE anna_commerce_guia_master NOLOGIN;
 CREATE ROLE anna_commerce_guia_consent NOLOGIN;
END $roles$;
GRANT USAGE ON SCHEMA anna_commerce_guia_link TO anna_commerce_guia_master,anna_commerce_guia_consent;
CREATE TABLE anna_commerce_guia_link.pilots (
 organization uuid NOT NULL, store uuid NOT NULL, instance uuid NOT NULL,
 enabled boolean NOT NULL DEFAULT false, until_at timestamptz NOT NULL, revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 PRIMARY KEY(organization,store,instance),
 FOREIGN KEY(organization,store,instance) REFERENCES anna_commerce_provisioning.installations(organization,store,instance)
);
CREATE FUNCTION anna_commerce_guia_link.bump_pilot_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,anna_commerce_guia_link AS $fn$
BEGIN
 IF (NEW.enabled,NEW.until_at) IS DISTINCT FROM (OLD.enabled,OLD.until_at) THEN NEW.revision=OLD.revision+1;
 ELSE NEW.revision=OLD.revision; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER pilot_revision BEFORE UPDATE ON anna_commerce_guia_link.pilots FOR EACH ROW EXECUTE FUNCTION anna_commerce_guia_link.bump_pilot_revision();
CREATE TABLE anna_commerce_guia_link.consent (
 organization uuid NOT NULL, store uuid NOT NULL, instance uuid NOT NULL,
 owner_actor uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
 listing_id uuid NOT NULL, listing_revision integer NOT NULL CHECK(listing_revision>0),
 profile_hash text NOT NULL CHECK(profile_hash ~ '^[0-9a-f]{64}$'),
 alias text NOT NULL CHECK(length(alias) BETWEEN 1 AND 120),
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 approved boolean NOT NULL, expires_at bigint NOT NULL,
 PRIMARY KEY(organization,store,instance),
 FOREIGN KEY(organization,store,instance) REFERENCES anna_commerce_guia_link.pilots
);
CREATE TABLE anna_commerce_guia_link.keys (
 fingerprint text PRIMARY KEY CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
 organization uuid NOT NULL, store uuid NOT NULL, instance uuid NOT NULL,
 public_key text NOT NULL CHECK(public_key ~ '^[A-Za-z0-9_-]{43}$'),
 revision integer NOT NULL CHECK(revision>0), active boolean NOT NULL,
 UNIQUE(organization,store,instance,revision),
 FOREIGN KEY(organization,store,instance) REFERENCES anna_commerce_guia_link.pilots
);
CREATE UNIQUE INDEX one_active_key ON anna_commerce_guia_link.keys(organization,store,instance) WHERE active;
CREATE TABLE anna_commerce_guia_link.challenges (
 id uuid PRIMARY KEY, nonce text UNIQUE NOT NULL CHECK(nonce ~ '^[A-Za-z0-9_-]{43}$'),
 organization uuid NOT NULL, store uuid NOT NULL, instance uuid NOT NULL,
 token text NOT NULL UNIQUE CHECK(length(token) BETWEEN 1 AND 8192),
 claims jsonb NOT NULL, used boolean NOT NULL DEFAULT false,
 proof_digest text CHECK(proof_digest ~ '^[0-9a-f]{64}$'), receipt text CHECK(length(receipt)<=8192),
 FOREIGN KEY(organization,store,instance) REFERENCES anna_commerce_guia_link.pilots
);
CREATE TABLE anna_commerce_guia_link.bindings (
 id uuid PRIMARY KEY REFERENCES anna_commerce_guia_link.challenges(id),
 organization uuid NOT NULL, store uuid NOT NULL, instance uuid NOT NULL,
 status text NOT NULL CHECK(status IN ('verified','revoked')),
 verified_at bigint NOT NULL, valid_until bigint NOT NULL CHECK(valid_until>verified_at),
 FOREIGN KEY(organization,store,instance) REFERENCES anna_commerce_guia_link.pilots
);
CREATE UNIQUE INDEX one_active_binding ON anna_commerce_guia_link.bindings(organization,store,instance) WHERE status='verified';
CREATE TABLE anna_commerce_guia_link.events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization uuid NOT NULL, store uuid NOT NULL, instance uuid NOT NULL, actor uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('consent','withdraw','enroll','challenge','verify','revoke')),
 at timestamptz NOT NULL DEFAULT clock_timestamp(), reference uuid
);
-- All mutations serialize on the same exact pilot row and lock upstream scope/installation.
-- The issuer's functions take an installation FOR UPDATE, so grant/status changes serialize.
CREATE FUNCTION anna_commerce_guia_link.lock_scope(o uuid,s uuid,i uuid,a uuid,master boolean)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_guia_link AS $fn$
DECLARE p anna_commerce_guia_link.pilots%ROWTYPE; now_epoch bigint;
BEGIN
 IF o IS NULL OR s IS NULL OR i IS NULL OR a IS NULL THEN RAISE EXCEPTION 'scope_denied'; END IF;
 SELECT * INTO p FROM anna_commerce_guia_link.pilots WHERE organization=o AND store=s AND instance=i FOR UPDATE;
 IF NOT FOUND OR NOT p.enabled OR p.until_at<=clock_timestamp() OR p.until_at>clock_timestamp()+interval '30 minutes' THEN RAISE EXCEPTION 'pilot_closed'; END IF;
 PERFORM 1 FROM anna_commerce_provisioning.pilot_scopes WHERE organization=o AND store=s AND active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'scope_denied'; END IF;
 PERFORM 1 FROM anna_commerce_provisioning.installations WHERE organization=o AND store=s AND instance=i AND status='active' AND (NOT master OR responsible=a) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'installation_denied'; END IF;
 now_epoch=floor(extract(epoch from clock_timestamp()))::bigint;
 RETURN now_epoch;
END $fn$;

-- Private consent role: an independently authenticated owner/Guia approval service
-- must call this. Master runtime has no EXECUTE. No consent is pre-populated.
CREATE FUNCTION anna_commerce_guia_link.owner_consent(o uuid,s uuid,i uuid,a uuid,expected integer,listing uuid,listing_rev integer,profile text,public_alias text,fpr text,expires bigint,approved boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_guia_link AS $fn$
DECLARE prior anna_commerce_guia_link.consent%ROWTYPE; n bigint; nextrev integer;
BEGIN
 n=anna_commerce_guia_link.lock_scope(o,s,i,a,false);
 IF a=(SELECT responsible FROM anna_commerce_provisioning.installations WHERE organization=o AND store=s AND instance=i) THEN RAISE EXCEPTION 'independent_owner_required'; END IF;
 SELECT * INTO prior FROM anna_commerce_guia_link.consent WHERE organization=o AND store=s AND instance=i;
 IF expected IS DISTINCT FROM coalesce(prior.revision,0) OR (prior.owner_actor IS NOT NULL AND prior.owner_actor<>a) THEN RAISE EXCEPTION 'consent_conflict'; END IF;
 IF approved IS NULL OR listing IS NULL OR listing_rev IS NULL OR listing_rev<1 OR profile IS NULL OR profile !~ '^[0-9a-f]{64}$' OR fpr IS NULL OR fpr !~ '^[0-9a-f]{64}$' OR public_alias IS NULL OR length(public_alias) NOT BETWEEN 1 AND 120 OR expires IS NULL OR expires<=n OR expires>n+1800 THEN RAISE EXCEPTION 'invalid_consent'; END IF;
 nextrev=expected+1;
 INSERT INTO anna_commerce_guia_link.consent VALUES(o,s,i,a,nextrev,listing,listing_rev,profile,public_alias,fpr,approved,expires)
 ON CONFLICT(organization,store,instance) DO UPDATE SET revision=nextrev,listing_id=listing,listing_revision=listing_rev,profile_hash=profile,alias=public_alias,fingerprint=fpr,approved=owner_consent.approved,expires_at=expires;
 UPDATE anna_commerce_guia_link.bindings SET status='revoked' WHERE organization=o AND store=s AND instance=i AND status='verified';
 INSERT INTO anna_commerce_guia_link.events(organization,store,instance,actor,action) VALUES(o,s,i,a,CASE WHEN approved THEN 'consent' ELSE 'withdraw' END);
 RETURN nextrev;
END $fn$;

-- Internal live snapshot; never granted directly to client roles.
CREATE FUNCTION anna_commerce_guia_link.snapshot(o uuid,s uuid,i uuid,a uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_guia_link AS $fn$
DECLARE n bigint; c anna_commerce_guia_link.consent%ROWTYPE; g anna_commerce_provisioning.grants%ROWTYPE; k anna_commerce_guia_link.keys%ROWTYPE; r integer; deadline bigint; pilot_revision integer;
BEGIN
 n=anna_commerce_guia_link.lock_scope(o,s,i,a,true);
 SELECT revision INTO r FROM anna_commerce_provisioning.installations WHERE organization=o AND store=s AND instance=i;
 SELECT * INTO g FROM anna_commerce_provisioning.grants WHERE organization=o AND store=s AND instance=i ORDER BY issued_at DESC LIMIT 1;
 SELECT * INTO c FROM anna_commerce_guia_link.consent WHERE organization=o AND store=s AND instance=i;
 IF g.jti IS NULL OR g.installation_revision<>r OR g.responsible<>a OR g.issued_at>n OR g.expires_at<=n OR c.revision IS NULL OR NOT c.approved OR c.expires_at<=n THEN RAISE EXCEPTION 'authorization_not_current'; END IF;
 SELECT * INTO k FROM anna_commerce_guia_link.keys WHERE organization=o AND store=s AND instance=i AND active;
 SELECT floor(extract(epoch from until_at))::bigint,revision INTO deadline,pilot_revision FROM anna_commerce_guia_link.pilots WHERE organization=o AND store=s AND instance=i;
 RETURN jsonb_build_object('org',o,'store',s,'instance',i,'registryRevision',r,'pilotRevision',pilot_revision,'grantJti',g.jti,'listingId',c.listing_id,'listingRevision',c.listing_revision,'publicProfileHash',c.profile_hash,'consentRevision',c.revision,'fingerprint',c.fingerprint,'kid',k.fingerprint,'publicKey',k.public_key,'keyRevision',k.revision,'publicStoreAlias',c.alias,'validUntil',least(g.expires_at,c.expires_at,deadline,n+1800),'now',n);
END $fn$;

CREATE FUNCTION anna_commerce_guia_link.master_action(o uuid,s uuid,i uuid,a uuid,op text,d jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,anna_commerce_guia_link AS $fn$
DECLARE x jsonb; n bigint; rev integer; ch anna_commerce_guia_link.challenges%ROWTYPE; bid uuid; b anna_commerce_guia_link.bindings%ROWTYPE; claim jsonb; proof text; result jsonb; until_epoch bigint; verified_epoch bigint;
BEGIN
 -- Revocation is permitted even after consent/grant expiration as long as pilot scope remains open.
 n=anna_commerce_guia_link.lock_scope(o,s,i,a,true);
 IF op='revoke' THEN
  UPDATE anna_commerce_guia_link.bindings SET status='revoked' WHERE organization=o AND store=s AND instance=i AND status='verified';
  UPDATE anna_commerce_guia_link.keys SET active=false WHERE organization=o AND store=s AND instance=i AND active;
  INSERT INTO anna_commerce_guia_link.events(organization,store,instance,actor,action) VALUES(o,s,i,a,'revoke');
  RETURN jsonb_build_object('revoked',true);
 END IF;
 x=anna_commerce_guia_link.snapshot(o,s,i,a);
 IF op='context' THEN RETURN x; END IF;
 IF op='enroll' THEN
  IF d->>'fingerprint' IS DISTINCT FROM x->>'fingerprint' OR (d->>'publicKey') IS NULL OR d->>'publicKey' !~ '^[A-Za-z0-9_-]{43}$' THEN RAISE EXCEPTION 'fingerprint_mismatch'; END IF;
  IF EXISTS(SELECT 1 FROM anna_commerce_guia_link.keys WHERE fingerprint=d->>'fingerprint') THEN RAISE EXCEPTION 'key_reuse'; END IF;
  SELECT coalesce(max(revision),0)+1 INTO rev FROM anna_commerce_guia_link.keys WHERE organization=o AND store=s AND instance=i;
  UPDATE anna_commerce_guia_link.keys SET active=false WHERE organization=o AND store=s AND instance=i AND active;
  UPDATE anna_commerce_guia_link.bindings SET status='revoked' WHERE organization=o AND store=s AND instance=i AND status='verified';
  INSERT INTO anna_commerce_guia_link.keys VALUES(d->>'fingerprint',o,s,i,d->>'publicKey',rev,true);
  INSERT INTO anna_commerce_guia_link.events(organization,store,instance,actor,action) VALUES(o,s,i,a,'enroll');
  RETURN jsonb_build_object('keyRevision',rev);
 END IF;
 IF x->>'kid' IS NULL OR x->>'kid'<>x->>'fingerprint' THEN RAISE EXCEPTION 'key_not_current'; END IF;
 IF op='challenge' THEN
  claim=d->'claims';
  IF claim IS NULL OR claim - ARRAY['aud','purpose','challengeId','nonce','iat','exp'] IS DISTINCT FROM x - ARRAY['fingerprint','publicKey','publicStoreAlias','validUntil','now'] OR claim->>'aud' IS DISTINCT FROM 'anna-commerce-local-link' OR claim->>'purpose' IS DISTINCT FROM 'guia-store-link' OR (claim->>'iat')::bigint NOT BETWEEN n-30 AND n OR (claim->>'exp')::bigint<=n OR (claim->>'exp')::bigint>least((x->>'validUntil')::bigint,(claim->>'iat')::bigint+1800) THEN RAISE EXCEPTION 'challenge_mismatch'; END IF;
  bid=(claim->>'challengeId')::uuid;
  INSERT INTO anna_commerce_guia_link.challenges(id,nonce,organization,store,instance,token,claims) VALUES(bid,claim->>'nonce',o,s,i,d->>'token',claim);
  INSERT INTO anna_commerce_guia_link.events(organization,store,instance,actor,action,reference) VALUES(o,s,i,a,'challenge',bid);
  RETURN jsonb_build_object('challengeId',bid);
 END IF;
 IF op NOT IN ('proof-context','accept','status') THEN RAISE EXCEPTION 'unknown_operation'; END IF;
 bid=(d->>'challengeId')::uuid;
 SELECT * INTO ch FROM anna_commerce_guia_link.challenges WHERE id=bid AND organization=o AND store=s AND instance=i;
 IF NOT FOUND OR ch.claims - ARRAY['aud','purpose','challengeId','nonce','iat','exp'] IS DISTINCT FROM x - ARRAY['fingerprint','publicKey','publicStoreAlias','validUntil','now'] THEN RAISE EXCEPTION 'challenge_not_current'; END IF;
 IF op='status' THEN
  SELECT * INTO b FROM anna_commerce_guia_link.bindings WHERE id=bid AND status='verified' AND valid_until>n;
  IF NOT FOUND OR d->>'listingId' IS DISTINCT FROM x->>'listingId' OR d->>'listingRevision' IS DISTINCT FROM x->>'listingRevision' OR d->>'publicProfileHash' IS DISTINCT FROM x->>'publicProfileHash' THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('bindingId',bid,'listingId',x->'listingId','publicStoreAlias',x->'publicStoreAlias','status','installation_verified_pilot','verifiedAt',b.verified_at,'validUntil',b.valid_until,'revision',x->'listingRevision');
 END IF;
 IF (ch.claims->>'exp')::bigint<=n THEN RAISE EXCEPTION 'challenge_expired'; END IF;
 IF op='proof-context' THEN RETURN jsonb_build_object('token',ch.token,'claims',ch.claims,'publicKey',x->'publicKey','publicStoreAlias',x->'publicStoreAlias','validUntil',x->'validUntil','now',n); END IF;
 proof=d->>'proofDigest';
 IF proof IS NULL OR proof !~ '^[0-9a-f]{64}$' OR d->>'token' IS DISTINCT FROM ch.token OR d->>'receipt' IS NULL THEN RAISE EXCEPTION 'invalid_proof_record'; END IF;
 IF ch.used THEN
  IF ch.proof_digest IS DISTINCT FROM proof OR NOT EXISTS(SELECT 1 FROM anna_commerce_guia_link.bindings WHERE id=bid AND status='verified' AND valid_until>n) THEN RAISE EXCEPTION 'replay_conflict'; END IF;
  RETURN jsonb_build_object('receipt',ch.receipt);
 END IF;
 until_epoch=(d->>'validUntil')::bigint; verified_epoch=(d->>'verifiedAt')::bigint;
 IF verified_epoch IS NULL OR verified_epoch NOT BETWEEN n-30 AND n OR until_epoch IS NULL OR until_epoch<=n OR until_epoch>least((x->>'validUntil')::bigint,(ch.claims->>'exp')::bigint) THEN RAISE EXCEPTION 'invalid_receipt_time'; END IF;
 UPDATE anna_commerce_guia_link.bindings SET status='revoked' WHERE organization=o AND store=s AND instance=i AND status='verified';
 INSERT INTO anna_commerce_guia_link.bindings VALUES(bid,o,s,i,'verified',verified_epoch,until_epoch);
 UPDATE anna_commerce_guia_link.challenges SET used=true,proof_digest=proof,receipt=d->>'receipt' WHERE id=bid;
 INSERT INTO anna_commerce_guia_link.events(organization,store,instance,actor,action,reference) VALUES(o,s,i,a,'verify',bid);
 RETURN jsonb_build_object('receipt',d->>'receipt');
END $fn$;

REVOKE ALL ON ALL TABLES IN SCHEMA anna_commerce_guia_link FROM PUBLIC,anna_commerce_guia_master,anna_commerce_guia_consent;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA anna_commerce_guia_link FROM PUBLIC,anna_commerce_guia_master,anna_commerce_guia_consent;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA anna_commerce_guia_link FROM PUBLIC,anna_commerce_guia_master,anna_commerce_guia_consent;
GRANT EXECUTE ON FUNCTION anna_commerce_guia_link.master_action(uuid,uuid,uuid,uuid,text,jsonb) TO anna_commerce_guia_master;
GRANT EXECUTE ON FUNCTION anna_commerce_guia_link.owner_consent(uuid,uuid,uuid,uuid,integer,uuid,integer,text,text,text,bigint,boolean) TO anna_commerce_guia_consent;
COMMIT;
