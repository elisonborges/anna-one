"""Isolated, synthetic-only Commerce–Guia identity protocol. No network or production credentials."""
import base64
import hashlib
import json
import re
import secrets
import sqlite3
import time
import uuid
from contextlib import contextmanager
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

AUD = "anna-commerce-local-link"
CHALLENGE = "anna.commerce.guia-link.challenge.v1"
PROOF = "anna.commerce.guia-link.proof.v1"
LICENSE = "anna.commerce.guia-link.lab-license.v1"
RECEIPT = "anna.commerce.guia-link.lab-receipt.v1"
LIMIT = 8192
PROOF_CONTEXT = b"anna.commerce.guia-link.proof.v1\x00"
SCOPE = {"org", "store", "instance"}
FIELDS = SCOPE | {"registryRevision", "grantJti", "listingId", "listingRevision", "publicProfileHash", "kid", "keyRevision"}

class Rejected(ValueError):
    pass

def require(condition, reason):
    if not condition:
        raise Rejected(reason)

def now_s():
    return int(time.time())

def b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")

def unb64(s, size=None):
    require(isinstance(s, str) and bool(re.fullmatch(r"[A-Za-z0-9_-]+", s)), "base64url")
    try:
        raw = base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
    except ValueError as exc:
        raise Rejected("base64url") from exc
    require(b64(raw) == s and (size is None or len(raw) == size), "base64url")
    return raw

def canonical(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()

def parse(raw, fields):
    require(isinstance(raw, bytes) and 0 < len(raw) <= LIMIT, "file-size")
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, "duplicate-key")
            result[key] = value
        return result
    try:
        obj = json.loads(raw.decode("utf-8"), object_pairs_hook=pairs, parse_constant=lambda _: (_ for _ in ()).throw(Rejected("json-constant")))
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise Rejected("invalid-json") from exc
    require(isinstance(obj, dict) and set(obj) == fields, "schema")
    return obj

def digest(raw):
    return hashlib.sha256(raw).hexdigest()

def public_bytes(key):
    return key.public_bytes(Encoding.Raw, PublicFormat.Raw)

def sign_token(key, typ, payload):
    h = b64(canonical({"alg": "EdDSA", "typ": typ}))
    p = b64(canonical(payload))
    body = (h + "." + p).encode("ascii")
    return body + b"." + b64(key.sign(body)).encode("ascii")

def check_sig(key, sig, body):
    try:
        key.verify(sig, body)
    except Exception as exc:
        raise Rejected("invalid-signature") from exc

def verify_token(token, key, typ, fields):
    require(isinstance(token, bytes) and 0 < len(token) <= LIMIT, "file-size")
    try:
        h, p, sig = token.decode("ascii").split(".")
    except (UnicodeError, ValueError) as exc:
        raise Rejected("invalid-token") from exc
    header = parse(unb64(h), {"alg", "typ"})
    require(header == {"alg": "EdDSA", "typ": typ}, "token-type")
    check_sig(key, unb64(sig, 64), (h + "." + p).encode("ascii"))
    return parse(unb64(p), fields)

def lab_id(value):
    require(isinstance(value, str) and bool(re.fullmatch(r"lab-[a-z0-9-]{1,80}", value)), "lab-only")

def scope_check(payload):
    for name in SCOPE | ({"grantJti", "listingId"} & payload.keys()):
        lab_id(payload[name])

def valid_time(p, now, max_seconds):
    require(type(p["iat"]) is int and type(p["exp"]) is int and p["iat"] <= now < p["exp"] <= p["iat"] + max_seconds, "expired-or-invalid-time")

def validate_challenge(token, authority, now):
    p = verify_token(token, authority, CHALLENGE, FIELDS | {"aud", "purpose", "challengeId", "nonce", "iat", "exp"})
    scope_check(p)
    require(p["aud"] == AUD and p["purpose"] == "guia-store-link", "audience-or-purpose")
    for field in ("registryRevision", "listingRevision", "keyRevision"):
        require(type(p[field]) is int and p[field] > 0, "invalid-revision")
    require(isinstance(p["publicProfileHash"], str) and re.fullmatch(r"[0-9a-f]{64}", p["publicProfileHash"]), "profile-hash")
    require(isinstance(p["kid"], str) and re.fullmatch(r"[0-9a-f]{64}", p["kid"]), "key-id")
    try:
        v = uuid.UUID(p["challengeId"])
        require(v.version == 4 and str(v) == p["challengeId"], "challenge-id")
    except (ValueError, TypeError, AttributeError) as exc:
        raise Rejected("challenge-id") from exc
    unb64(p["nonce"], 32)
    valid_time(p, now, 1800)
    return p

def make_proof(token, installation_key, authority, license_token, license_authority, *, admin_confirmed=False, now=None):
    """Offline: input files and pinned public keys only, no database or HTTP."""
    now = now_s() if now is None else now
    require(admin_confirmed is True, "local-admin-consent-required")
    p = validate_challenge(token, authority, now)
    lic = verify_token(license_token, license_authority, LICENSE, SCOPE | {"grantJti", "registryRevision", "aud", "iat", "exp"})
    scope_check(lic)
    valid_time(lic, now, 86400 * 30)
    require(lic["aud"] == "anna-commerce-pdv-lab" and all(lic[k] == p[k] for k in SCOPE | {"grantJti", "registryRevision"}), "license-scope")
    kid = digest(public_bytes(installation_key.public_key()))
    require(kid == p["kid"], "installation-key")
    return canonical({"type": PROOF, "challengeDigest": digest(token), "challengeId": p["challengeId"], "nonce": p["nonce"], "kid": kid, "signature": b64(installation_key.sign(PROOF_CONTEXT + token))})

SCHEMA = """
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS installations (
  instance TEXT PRIMARY KEY, org TEXT NOT NULL, store TEXT NOT NULL, registryRevision INTEGER NOT NULL,
  grantJti TEXT NOT NULL, grantUntil INTEGER NOT NULL, active INTEGER NOT NULL CHECK(active IN(0,1)),
  listingId TEXT NOT NULL, listingRevision INTEGER NOT NULL, listingUntil INTEGER NOT NULL, publicProfileHash TEXT NOT NULL, alias TEXT NOT NULL,
  consent INTEGER NOT NULL CHECK(consent IN(0,1)), kid TEXT, publicKey BLOB, keyRevision INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS distinct_installation_keys ON installations(kid) WHERE kid IS NOT NULL;
CREATE TABLE IF NOT EXISTS key_history(kid TEXT PRIMARY KEY, instance TEXT NOT NULL REFERENCES installations(instance), enrolledAt INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS key_history_immutable_update BEFORE UPDATE ON key_history BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER IF NOT EXISTS key_history_immutable_delete BEFORE DELETE ON key_history BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TABLE IF NOT EXISTS challenges (
  id TEXT PRIMARY KEY, nonce TEXT UNIQUE NOT NULL, instance TEXT NOT NULL REFERENCES installations(instance),
  token BLOB UNIQUE NOT NULL, used INTEGER NOT NULL DEFAULT 0, proofDigest TEXT, receipt BLOB);
CREATE TABLE IF NOT EXISTS bindings (
  id TEXT PRIMARY KEY, challengeId TEXT UNIQUE NOT NULL REFERENCES challenges(id),
  instance TEXT NOT NULL REFERENCES installations(instance), status TEXT NOT NULL, verifiedAt INTEGER NOT NULL, validUntil INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY, instance TEXT NOT NULL, action TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS events_immutable_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER IF NOT EXISTS events_immutable_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'immutable'); END;
"""

class Registry:
    """SQLite synthetic registry. BEGIN IMMEDIATE serializes checks and writes.
    Not a substitute for Portal authorization or production SQL role restrictions."""
    def __init__(self, path, authority, receipt_key, *, enabled=False):
        require(enabled is True, "lab-disabled")
        require(path == ":memory:" or str(path).endswith(".lab.sqlite"), "lab-file-only")
        self.db = sqlite3.connect(path, timeout=10, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)
        self.authority = authority
        self.receipt_key = receipt_key

    @contextmanager
    def transaction(self):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.db.execute("COMMIT")
        except BaseException:
            self.db.execute("ROLLBACK")
            raise

    def row(self, instance):
        lab_id(instance)
        row = self.db.execute("SELECT * FROM installations WHERE instance=?", (instance,)).fetchone()
        require(row is not None, "installation-not-found")
        return row

    def event(self, instance, action, now):
        self.db.execute("INSERT INTO events(instance,action,at) VALUES(?,?,?)", (instance,action,now))

    def fixture(self, *, org, store, instance, grant_jti, grant_until, listing_id, listing_until, alias, profile):
        for value in (org, store, instance, grant_jti, listing_id):
            lab_id(value)
        require(isinstance(alias,str) and alias.startswith("Fictício "), "synthetic-alias")
        self.db.execute("INSERT INTO installations(instance,org,store,registryRevision,grantJti,grantUntil,active,listingId,listingRevision,listingUntil,publicProfileHash,alias,consent) VALUES(?,?,?,1,?,?,1,?,1,?,?,?,0)",
                        (instance,org,store,grant_jti,grant_until,listing_id,listing_until,digest(canonical(profile)),alias))

    def enroll(self, instance, pub, fingerprint, *, master=False, owner=False, now):
        require(master is True and owner is True, "dual-consent")
        require(isinstance(pub,bytes) and len(pub)==32 and digest(pub)==fingerprint, "fingerprint")
        Ed25519PublicKey.from_public_bytes(pub)
        with self.transaction():
            r=self.row(instance)
            require(r["active"] and now < r["grantUntil"], "inactive-or-expired-grant")
            require(r["kid"] != fingerprint, "new-key-required")
            require(self.db.execute("SELECT 1 FROM key_history WHERE kid=?",(fingerprint,)).fetchone() is None, "key-already-registered")
            self.db.execute("INSERT INTO key_history VALUES(?,?,?)",(fingerprint,instance,now))
            self.db.execute("UPDATE installations SET kid=?,publicKey=?,keyRevision=keyRevision+1,consent=1 WHERE instance=?", (fingerprint,pub,instance))
            self.db.execute("UPDATE bindings SET status='revoked' WHERE instance=?", (instance,))
            self.event(instance,"enroll-or-rotate",now)

    def current(self, row, p, now):
        require(row["active"] and row["consent"] and row["kid"] and now < min(row["grantUntil"], row["listingUntil"]), "inactive-consent-or-grant")
        require(all(row[k] == p[k] for k in FIELDS), "scope-or-revision-changed")

    def challenge(self, instance, *, master=False, owner=False, now):
        require(master is True and owner is True, "dual-consent")
        with self.transaction():
            r=self.row(instance)
            p={k:r[k] for k in FIELDS}
            self.current(r,p,now)
            p.update(aud=AUD,purpose="guia-store-link",challengeId=str(uuid.uuid4()),nonce=b64(secrets.token_bytes(32)),iat=now,exp=min(now+1800,r["grantUntil"],r["listingUntil"]))
            token=sign_token(self.authority,CHALLENGE,p)
            self.db.execute("INSERT INTO challenges(id,nonce,instance,token) VALUES(?,?,?,?)",(p["challengeId"],p["nonce"],instance,token))
            self.event(instance,"challenge",now)
            return token

    def accept(self, token, proof, *, master=False, owner=False, now):
        require(master is True and owner is True, "dual-consent")
        p=validate_challenge(token,self.authority.public_key(),now)
        q=parse(proof,{"type","challengeDigest","challengeId","nonce","kid","signature"})
        require(q["type"]==PROOF and q["challengeDigest"]==digest(token) and all(q[k]==p[k] for k in ("challengeId","nonce","kid")), "proof-scope")
        sig=unb64(q["signature"],64)
        proof_digest=digest(canonical(q))
        with self.transaction():
            r=self.row(p["instance"])
            self.current(r,p,now)
            entry=self.db.execute("SELECT * FROM challenges WHERE id=? AND nonce=? AND token=?",(p["challengeId"],p["nonce"],token)).fetchone()
            require(entry is not None,"unknown-challenge")
            check_sig(Ed25519PublicKey.from_public_bytes(r["publicKey"]),sig,PROOF_CONTEXT+token)
            if entry["used"]:
                require(entry["proofDigest"]==proof_digest,"replay-conflict")
                binding=self.db.execute("SELECT * FROM bindings WHERE challengeId=?",(entry["id"],)).fetchone()
                require(binding is not None and binding["status"]=="verified" and now<binding["validUntil"],"binding-revoked")
                return entry["receipt"]
            binding_id=str(uuid.uuid4())
            expires=min(now+1800,r["grantUntil"],r["listingUntil"])
            receipt=sign_token(self.receipt_key,RECEIPT,{"bindingId":binding_id,"listingId":r["listingId"],"publicStoreAlias":r["alias"],"status":"installation_verified_pilot","verifiedAt":now,"validUntil":expires,"revision":r["listingRevision"]})
            self.db.execute("UPDATE bindings SET status='revoked' WHERE instance=? AND status='verified'",(p["instance"],))
            self.db.execute("INSERT INTO bindings VALUES(?,?,?,'verified',?,?)",(binding_id,entry["id"],p["instance"],now,expires))
            self.db.execute("UPDATE challenges SET used=1,proofDigest=?,receipt=? WHERE id=?",(proof_digest,receipt,entry["id"]))
            self.event(p["instance"],"verified",now)
            return receipt

    def revoke(self, instance, *, master=False, owner=False, now):
        require(master is True or owner is True,"revocation-role")
        with self.transaction():
            self.row(instance)
            self.db.execute("UPDATE installations SET consent=0 WHERE instance=?",(instance,))
            self.db.execute("UPDATE bindings SET status='revoked' WHERE instance=?",(instance,))
            self.event(instance,"revoked",now)

    def status(self, binding_id, listing_id, listing_revision, profile, *, now):
        """Fail closed. Caller must obtain current state, never display cached receipt as proof."""
        try:
            with self.transaction():
                b=self.db.execute("SELECT * FROM bindings WHERE id=?",(binding_id,)).fetchone()
                require(b is not None and b["status"]=="verified" and now<b["validUntil"],"not-current")
                ch=self.db.execute("SELECT * FROM challenges WHERE id=?",(b["challengeId"],)).fetchone()
                p=verify_token(ch["token"],self.authority.public_key(),CHALLENGE,FIELDS | {"aud","purpose","challengeId","nonce","iat","exp"})
                r=self.row(b["instance"])
                self.current(r,p,now)
                require(r["listingId"]==listing_id and r["listingRevision"]==listing_revision and r["publicProfileHash"]==digest(canonical(profile)),"listing-changed")
                return verify_token(ch["receipt"],self.receipt_key.public_key(),RECEIPT,{"bindingId","listingId","publicStoreAlias","status","verifiedAt","validUntil","revision"})
        except (Rejected,sqlite3.Error,TypeError,ValueError):
            return None
