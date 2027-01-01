import json
import os
import sqlite3
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from protocol import *
from cryptography.hazmat.primitives.serialization import PrivateFormat, NoEncryption

T = 1800000000
PROFILE = {"alias":"Fictício São João", "category":"mercearia"}
S = {"org":"lab-org", "store":"lab-store", "instance":"lab-instance"}
class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.path=Path(self.tmp.name)/"test.lab.sqlite"
        self.authority=Ed25519PrivateKey.generate()
        self.license_key=Ed25519PrivateKey.generate()
        self.receipt=Ed25519PrivateKey.generate()
        self.local=Ed25519PrivateKey.generate()
        self.reg=Registry(self.path,self.authority,self.receipt,enabled=True)
        self.reg.fixture(**S,grant_jti="lab-grant",grant_until=T+3600,listing_id="lab-listing",listing_until=T+900,alias=PROFILE["alias"],profile=PROFILE)
        self.enroll()
        self.lic=self.license()
        self.token=self.reg.challenge(S["instance"],master=True,owner=True,now=T)

    def tearDown(self):
        self.reg.db.close()
        self.tmp.cleanup()

    def enroll(self,key=None):
        pub=public_bytes((key or self.local).public_key())
        self.reg.enroll(S["instance"],pub,digest(pub),master=True,owner=True,now=T)

    def license(self,**changes):
        p={**S,"grantJti":"lab-grant","registryRevision":1,"aud":"anna-commerce-pdv-lab","iat":T-10,"exp":T+3600}
        p.update(changes)
        return sign_token(self.license_key,LICENSE,p)

    def proof(self,token=None,key=None,lic=None,now=T,admin=True):
        return make_proof(token or self.token,key or self.local,self.authority.public_key(),lic or self.lic,self.license_key.public_key(),admin_confirmed=admin,now=now)

    def accept(self,proof=None,token=None,now=T):
        return self.reg.accept(token or self.token,proof or self.proof(token=token),master=True,owner=True,now=now)

    def payload(self,token=None):
        return validate_challenge(token or self.token,self.authority.public_key(),T)

    def assert_rejected(self,fn):
        with self.assertRaises(Rejected):fn()

    def test_complete_offline_file_exchange_and_receipt(self):
        folder=Path(self.tmp.name)
        (folder/"challenge.txt").write_bytes(self.token)
        (folder/"proof.json").write_bytes(self.proof(token=(folder/"challenge.txt").read_bytes()))
        receipt=self.accept(proof=(folder/"proof.json").read_bytes())
        q=verify_token(receipt,self.receipt.public_key(),RECEIPT,{"bindingId","listingId","publicStoreAlias","status","verifiedAt","validUntil","revision"})
        self.assertEqual(q["publicStoreAlias"],PROFILE["alias"])
        self.assertEqual(q["validUntil"],T+900)
        self.assertEqual(q,self.reg.status(q["bindingId"],"lab-listing",1,PROFILE,now=T))
        self.assertEqual(receipt,self.accept())
        self.assertEqual(1,self.reg.db.execute("SELECT count(*) FROM bindings").fetchone()[0])
        self.assertNotIn(b"lab-instance",unb64(receipt.decode().split(".")[1]))

    def test_disabled(self):
        self.assert_rejected(lambda:Registry(":memory:",self.authority,self.receipt))
        self.assert_rejected(lambda:Registry("production.sqlite",self.authority,self.receipt,enabled=True))

    def test_no_real_scope(self):
        self.assert_rejected(lambda:self.reg.fixture(**{**S,"instance":"production"},grant_jti="lab-grant",grant_until=T+3600,listing_id="lab-listing",listing_until=T+900,alias=PROFILE["alias"],profile=PROFILE))

    def test_local_consent(self):self.assert_rejected(lambda:self.proof(admin=False))
    def test_master_and_owner(self):
        self.assert_rejected(lambda:self.reg.challenge(S["instance"],master=True,now=T))
        self.assert_rejected(lambda:self.reg.accept(self.token,self.proof(),owner=True,now=T))
    def test_wrong_installation_key(self):self.assert_rejected(lambda:self.proof(key=Ed25519PrivateKey.generate()))
    def test_wrong_license_scope(self):self.assert_rejected(lambda:self.proof(lic=self.license(org="lab-foreign")))
    def test_wrong_license_grant(self):self.assert_rejected(lambda:self.proof(lic=self.license(grantJti="lab-other")))
    def test_expired_license(self):self.assert_rejected(lambda:self.proof(lic=self.license(exp=T)))
    def test_wrong_license_authority(self):
        self.assert_rejected(lambda:make_proof(self.token,self.local,self.authority.public_key(),self.lic,Ed25519PrivateKey.generate().public_key(),admin_confirmed=True,now=T))
    def test_wrong_challenge_authority(self):
        self.assert_rejected(lambda:make_proof(self.token,self.local,Ed25519PrivateKey.generate().public_key(),self.lic,self.license_key.public_key(),admin_confirmed=True,now=T))
    def test_expired_challenge(self):self.assert_rejected(lambda:self.proof(now=T+900))
    def test_future_challenge(self):self.assert_rejected(lambda:self.proof(now=T-1))
    def test_tampered_token(self):
        parts=self.token.split(b".")
        parts[1]=b64(canonical({**self.payload(),"org":"lab-other"})).encode()
        self.assert_rejected(lambda:self.proof(token=b".".join(parts)))
    def test_wrong_audience(self):
        token=sign_token(self.authority,CHALLENGE,{**self.payload(),"aud":"other"})
        self.assert_rejected(lambda:self.proof(token=token))
    def test_wrong_type(self):
        self.assert_rejected(lambda:self.proof(token=sign_token(self.authority,LICENSE,self.payload())))
    def test_overlong_challenge(self):self.assert_rejected(lambda:self.proof(token=b"x"*8193))
    def test_extra_field(self):
        self.assert_rejected(lambda:self.proof(token=sign_token(self.authority,CHALLENGE,{**self.payload(),"customer":"not permitted"})))
    def test_duplicate_proof_field(self):
        q=self.proof().replace(b'"type":',b'"type":"duplicate","type":')
        self.assert_rejected(lambda:self.accept(proof=q))
    def test_extra_proof_field(self):
        self.assert_rejected(lambda:self.accept(proof=canonical({**json.loads(self.proof()),"publicKey":"untrusted"})))
    def test_proof_bad_signature(self):
        self.assert_rejected(lambda:self.accept(proof=canonical({**json.loads(self.proof()),"signature":b64(b"\x00"*64)})))
    def test_noncanonical_base64(self):
        self.assert_rejected(lambda:self.accept(proof=canonical({**json.loads(self.proof()),"signature":json.loads(self.proof())["signature"]+"="})))
    def test_unknown_signed_challenge(self):
        t=sign_token(self.authority,CHALLENGE,{**self.payload(),"challengeId":str(uuid.uuid4())})
        self.assert_rejected(lambda:self.accept(token=t))
    def test_revoked_before_confirmation(self):
        proof=self.proof()
        self.reg.revoke(S["instance"],owner=True,now=T)
        self.assert_rejected(lambda:self.accept(proof=proof))
    def test_revoked_receipt_and_replay(self):
        proof=self.proof(); rec=self.accept(proof=proof)
        q=json.loads(unb64(rec.decode().split(".")[1]))
        self.reg.revoke(S["instance"],master=True,now=T+1)
        self.assertIsNone(self.reg.status(q["bindingId"],"lab-listing",1,PROFILE,now=T+2))
        self.assert_rejected(lambda:self.accept(proof=proof,now=T+2))
    def test_rotation_rejects_old_proof(self):
        proof=self.proof()
        self.enroll(Ed25519PrivateKey.generate())
        self.assert_rejected(lambda:self.accept(proof=proof))
    def test_retired_key_cannot_be_reused(self):
        self.enroll(Ed25519PrivateKey.generate())
        self.assert_rejected(lambda:self.enroll(self.local))
    def test_same_key_cannot_enroll_another_installation(self):
        self.reg.fixture(org="lab-other",store="lab-other",instance="lab-other",grant_jti="lab-other",grant_until=T+3600,listing_id="lab-other",listing_until=T+900,alias="Fictício Outro",profile=PROFILE)
        pub=public_bytes(self.local.public_key())
        self.assert_rejected(lambda:self.reg.enroll("lab-other",pub,digest(pub),master=True,owner=True,now=T))
    def test_new_binding_supersedes_old(self):
        q=json.loads(unb64(self.accept().decode().split(".")[1]))
        new=self.reg.challenge(S["instance"],master=True,owner=True,now=T)
        self.accept(token=new)
        self.assertIsNone(self.reg.status(q["bindingId"],"lab-listing",1,PROFILE,now=T))
        self.assert_rejected(lambda:self.accept())
    def test_cli_actual_file_exchange(self):
        import sys
        folder=Path(self.tmp.name); now=now_s()
        self.reg.db.execute("UPDATE installations SET grantUntil=?,listingUntil=?",(now+3600,now+900))
        token=self.reg.challenge(S["instance"],master=True,owner=True,now=now)
        fixtures={"challenge":token,"license":self.license(iat=now-1,exp=now+3600),"local-key":self.local.private_bytes(Encoding.Raw,PrivateFormat.Raw,NoEncryption()),"authority-key":public_bytes(self.authority.public_key()),"license-authority-key":public_bytes(self.license_key.public_key())}
        args=[sys.executable,str(Path(__file__).with_name("offline_cli.py"))]
        for k,v in fixtures.items():
            f=folder/k;f.write_bytes(v);f.chmod(0o600);args += ["--"+k,str(f)]
        out=folder/"proof.json";args += ["--output",str(out)]
        rejected=subprocess.run(args,capture_output=True)
        self.assertEqual(rejected.returncode,1);self.assertFalse(out.exists())
        subprocess.run(args+["--confirm-lab-admin"],check=True,capture_output=True)
        self.reg.accept(token,out.read_bytes(),master=True,owner=True,now=now_s())
        self.assertEqual(subprocess.run(args+["--confirm-lab-admin"],capture_output=True).returncode,1)
    def test_registry_revision_changed(self):
        proof=self.proof()
        self.reg.db.execute("UPDATE installations SET registryRevision=2")
        self.assert_rejected(lambda:self.accept(proof=proof))
    def test_listing_revision_and_profile_changed(self):
        q=json.loads(unb64(self.accept().decode().split(".")[1]))
        self.assertIsNone(self.reg.status(q["bindingId"],"lab-listing",2,PROFILE,now=T))
        self.assertIsNone(self.reg.status(q["bindingId"],"lab-listing",1,{**PROFILE,"alias":"Other"},now=T))
        self.reg.db.execute("UPDATE installations SET listingRevision=2")
        self.assertIsNone(self.reg.status(q["bindingId"],"lab-listing",1,PROFILE,now=T))
    def test_grant_revoked(self):
        proof=self.proof()
        self.reg.db.execute("UPDATE installations SET active=0")
        self.assert_rejected(lambda:self.accept(proof=proof))
    def test_immutable_events(self):
        with self.assertRaises(sqlite3.IntegrityError):self.reg.db.execute("DELETE FROM events")
    def test_unavailable_registry(self):
        rec=self.accept(); q=json.loads(unb64(rec.decode().split(".")[1]))
        self.reg.db.close()
        self.assertIsNone(self.reg.status(q["bindingId"],"lab-listing",1,PROFILE,now=T))
    def test_concurrent_identical_replay(self):
        proof=self.proof(); barrier=threading.Barrier(2); results=[]; errors=[]
        def worker():
            r=Registry(self.path,self.authority,self.receipt,enabled=True)
            try:
                barrier.wait()
                results.append(r.accept(self.token,proof,master=True,owner=True,now=T))
            except Exception as exc:errors.append(exc)
            finally:r.db.close()
        threads=[threading.Thread(target=worker) for _ in range(2)]
        for t in threads:t.start()
        for t in threads:t.join()
        self.assertEqual(errors,[]);self.assertEqual(len(results),2);self.assertEqual(*results)
        self.assertEqual(self.reg.db.execute("SELECT count(*) FROM bindings").fetchone()[0],1)
    def test_concurrent_revoke_and_accept(self):
        proof=self.proof(); barrier=threading.Barrier(2); results=[]; errors=[]
        def worker(revoke):
            r=Registry(self.path,self.authority,self.receipt,enabled=True)
            try:
                barrier.wait()
                if revoke:r.revoke(S["instance"],master=True,now=T)
                else:results.append(r.accept(self.token,proof,master=True,owner=True,now=T))
            except Rejected:pass
            except Exception as exc:errors.append(exc)
            finally:r.db.close()
        threads=[threading.Thread(target=worker,args=(x,)) for x in (True,False)]
        for t in threads:t.start()
        for t in threads:t.join()
        self.assertEqual(errors,[]);self.assertEqual(self.reg.db.execute("SELECT count(*) FROM bindings WHERE status='verified'").fetchone()[0],0)
        self.assert_rejected(lambda:self.accept(proof=proof))
    def test_node_interoperability_unicode(self):
        # Exact compact-token bytes, JS verifies Python challenge and signs proof.
        env={**os.environ,"LAB_TOKEN":self.token.decode(),"LAB_AUTH":b64(public_bytes(self.authority.public_key())),
             "LAB_LOCAL":b64(self.local.private_bytes(Encoding.DER,PrivateFormat.PKCS8,NoEncryption())),
             "LAB_PROFILE":canonical(PROFILE).decode()}
        script="""
const c=require('node:crypto');
const t=process.env.LAB_TOKEN, [h,p,s]=t.split('.');
const pub=c.createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(process.env.LAB_AUTH,'base64url')]),format:'der',type:'spki'});
if(!c.verify(null,Buffer.from(h+'.'+p),pub,Buffer.from(s,'base64url'))) throw Error('signature');
const claims=JSON.parse(Buffer.from(p,'base64url'));
const hash=x=>c.createHash('sha256').update(x).digest('hex');
if(claims.publicProfileHash!==hash(Buffer.from(process.env.LAB_PROFILE))) throw Error('unicode digest');
const key=c.createPrivateKey({key:Buffer.from(process.env.LAB_LOCAL,'base64url'),format:'der',type:'pkcs8'});
const sig=c.sign(null,Buffer.concat([Buffer.from('anna.commerce.guia-link.proof.v1\\0'),Buffer.from(t)]),key);
console.log(JSON.stringify({type:'anna.commerce.guia-link.proof.v1',challengeDigest:hash(t),challengeId:claims.challengeId,nonce:claims.nonce,kid:claims.kid,signature:sig.toString('base64url')}));
"""
        p=subprocess.check_output(["node","-e",script],env=env).strip()
        self.assertEqual(json.loads(p),json.loads(self.proof()))
        self.accept(proof=p)

if __name__=="__main__":unittest.main(verbosity=2)
