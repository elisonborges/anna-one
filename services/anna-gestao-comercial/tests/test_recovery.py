import unittest,tempfile,pathlib,sys,sqlite3,json,base64,struct,os,subprocess
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from Crypto.Cipher import AES
from core import Database,RuleError,new_id
from recovery_tool import recover_backup,decrypt_container,review_recovery,prepare_demo_resume,MAGIC,FORMAT

def b64(raw):return base64.urlsafe_b64encode(raw).decode().rstrip('=')
def encryption(raw,kind='sqlite'):
    a,b,data=os.urandom(32),os.urandom(32),os.urandom(32)
    created='2026-12-30T20:00:00.000Z';frame=json.dumps({'format':FORMAT,'kind':kind,'createdAt':created},separators=(',',':')).encode()
    data_iv=os.urandom(12);h={'format':FORMAT,'kind':kind,'createdAt':created,'dataIV':b64(data_iv),'slots':[]}
    for i,k in enumerate((a,b)):
        iv=os.urandom(12);c=AES.new(k,AES.MODE_GCM,nonce=iv);c.update(frame+f'|slot:{i}'.encode());ct,tag=c.encrypt_and_digest(data);h['slots'].append({'iv':b64(iv),'wrapped':b64(ct+tag)})
    c=AES.new(data,AES.MODE_GCM,nonce=data_iv);c.update(frame+b'|data');ct,tag=c.encrypt_and_digest(raw);header=json.dumps(h,separators=(',',':')).encode()
    return MAGIC+struct.pack('>I',len(header))+header+ct+tag,['AC1-'+b64(a),'AC1-'+b64(b)]
class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.dir=tempfile.TemporaryDirectory();self.folder=pathlib.Path(self.dir.name);self.db=Database(self.folder/'source.sqlite');self.db.initialize(seed=True);self.raw=self.db.backup_snapshot();self.container,self.keys=encryption(self.raw);self.backup=self.folder/'test.annabackup';self.backup.write_bytes(self.container)
    def tearDown(self):self.dir.cleanup()
    def test_two_independent_keys_reconstruct_and_seal_without_original(self):
        for i,k in enumerate(self.keys):
            decoded,at=decrypt_container(self.container,k);self.assertEqual(decoded,self.raw);out=self.folder/f'recover-{i}.sqlite'
            before=self.db.state();r=recover_backup(self.backup,out,k);self.assertTrue(r['activationRequired']);self.assertFalse(r['activeDatabaseChanged']);self.assertEqual(r['counts']['products'],3);self.assertTrue(Database(out).pending_recovery());self.assertEqual(self.db.state(),before);self.assertFalse(self.db.pending_recovery())
        # No active server or original source file required: snapshot remains usable.
        pathlib.Path(self.db.path).unlink();dest=self.folder/'new.sqlite';r=recover_backup(self.backup,dest,self.keys[0]);self.assertTrue(dest.exists());self.assertEqual(r['integrity'],'ok');proc=subprocess.run([sys.executable,str(pathlib.Path(__file__).resolve().parents[1]/'server.py'),'--data',str(dest),'--no-browser','--port','0'],capture_output=True,text=True,timeout=10);self.assertNotEqual(proc.returncode,0);self.assertIn('aguardando conferência',proc.stderr)
    def test_tamper_wrong_scope_wrong_key_and_overwrite_are_refused(self):
        dest=self.folder/'existing.sqlite';dest.write_bytes(b'preserve')
        with self.assertRaises(RuleError):recover_backup(self.backup,dest,self.keys[0])
        self.assertEqual(dest.read_bytes(),b'preserve')
        out=self.folder/'wrong.sqlite'
        with self.assertRaises(RuleError):recover_backup(self.backup,out,self.keys[0],org='wrong',store='wrong')
        with self.assertRaises(RuleError):recover_backup(self.backup,out,'AC1-'+b64(os.urandom(32)))
        bad=self.folder/'tampered.annabackup';bad.write_bytes(self.container[:-1]+bytes([self.container[-1]^1]))
        with self.assertRaises(RuleError):recover_backup(bad,out,self.keys[0])
        self.assertFalse(out.exists());self.assertEqual(list(self.folder.glob('.anna-recovery-*')),[])
        demo,keys=encryption(b'{}','demo-json')
        with self.assertRaises(RuleError):decrypt_container(demo,keys[0])

    def test_review_and_explicit_demo_handoff_preserve_sealed_source(self):
        source=self.folder/'sealed.sqlite';recover_backup(self.backup,source,self.keys[0]);digest=source.read_bytes()
        info=review_recovery(source);self.assertTrue(info['canPrepareDemo']);self.assertEqual(info['openShifts'],0)
        dest=self.folder/'resumed.sqlite'
        with self.assertRaises(RuleError):prepare_demo_resume(source,dest)
        self.assertFalse(dest.exists())
        r=prepare_demo_resume(source,dest,original_isolated=True,operations_reconciled=True)
        self.assertNotEqual(info['originalInstance'],r['newInstance']);self.assertEqual(source.read_bytes(),digest);self.assertTrue(Database(source).pending_recovery())
        resumed=Database(dest);self.assertFalse(resumed.pending_recovery());resumed.initialize(seed=True);self.assertEqual(resumed.state()['instance'],r['newInstance']);self.assertEqual(len(resumed.catalog('')),3)
        with self.assertRaises(RuleError):prepare_demo_resume(source,dest,original_isolated=True,operations_reconciled=True)
    def test_open_shift_cannot_be_resumed_automatically(self):
        self.db.open(new_id(),{'opening':100});raw=self.db.backup_snapshot();container,keys=encryption(raw);src=self.folder/'open.annabackup';src.write_bytes(container)
        sealed=self.folder/'sealed-open.sqlite';recover_backup(src,sealed,keys[0]);info=review_recovery(sealed);self.assertEqual(info['openShifts'],1);self.assertFalse(info['canPrepareDemo'])
        with self.assertRaises(RuleError):prepare_demo_resume(sealed,self.folder/'resume-open.sqlite',original_isolated=True,operations_reconciled=True)
        self.assertTrue(Database(sealed).pending_recovery())

if __name__=='__main__':unittest.main()
