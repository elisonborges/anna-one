import unittest,tempfile,pathlib,sys,sqlite3,json,base64,struct,os,subprocess
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from Crypto.Cipher import AES
from contextlib import closing
from core import Database,RuleError,new_id
from recovery_tool import recover_backup,decrypt_container,review_recovery,check_recovery_operation,reconcile_demo_shifts,prepare_demo_resume,MAGIC,FORMAT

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


    def test_reconcile_open_shifts_in_separate_sealed_copy(self):
        a=self.db.open(new_id(),{'opening':1000});self.db.cash(new_id(),{'shift':a['shift'],'delta':500,'reason':'Troco'})
        other=Database(self.db.path,terminal='PDV-02',operator='operador-2');b=other.open(new_id(),{'opening':2000})
        container,keys=encryption(self.db.backup_snapshot());src=self.folder/'open2.annabackup';src.write_bytes(container)
        sealed=self.folder/'sealed2.sqlite';recover_backup(src,sealed,keys[0]);before=sealed.read_bytes()
        info=review_recovery(sealed);self.assertEqual(info['openShifts'],2)
        self.assertEqual({r['terminal']:r['expected'] for r in info['shiftDetails']},{'PDV-01':1500,'PDV-02':2000})
        readings=[{'shift':a['shift'],'counted':1450,'reason':'Diferença contada'},{'shift':b['shift'],'counted':2000,'reason':'Conferido'}]
        dst=self.folder/'reconciled.sqlite'
        for invalid in (readings[:1],readings[:1]*2,[{**readings[0],'counted':-1},readings[1]],[{**readings[0],'reason':''},readings[1]]):
            with self.assertRaises(RuleError):reconcile_demo_shifts(sealed,dst,invalid,original_isolated=True,operations_reconciled=True)
            self.assertFalse(dst.exists())
        with self.assertRaises(RuleError):reconcile_demo_shifts(sealed,dst,readings)
        result=reconcile_demo_shifts(sealed,dst,readings,original_isolated=True,operations_reconciled=True)
        self.assertTrue(result['stillSealed']);self.assertEqual(sealed.read_bytes(),before);self.assertEqual(review_recovery(dst)['openShifts'],0)
        self.assertEqual({r['terminal']:r['difference'] for r in result['reconciled']},{'PDV-01':-50,'PDV-02':0})
        self.assertEqual(review_recovery(dst)['counts'],info['counts'])
        with closing(sqlite3.connect(dst)) as c:
            self.assertEqual(c.execute("SELECT count(*) FROM audit WHERE kind='close'").fetchone()[0],2)
            self.assertEqual(c.execute("SELECT count(*) FROM meta WHERE key LIKE 'recovery_reconciliation:%'").fetchone()[0],1)
        with self.assertRaises(RuleError):reconcile_demo_shifts(sealed,dst,readings,original_isolated=True,operations_reconciled=True)
        resumed=self.folder/'resume2.sqlite';prepare_demo_resume(dst,resumed,original_isolated=True,operations_reconciled=True)
        self.assertFalse(Database(resumed).pending_recovery());self.assertTrue(Database(dst).pending_recovery());self.assertTrue(Database(sealed).pending_recovery())
        self.assertEqual(self.db.state()['current']['shift'],a['shift'])


    def test_operation_evidence_is_read_only_and_never_allows_replay(self):
        rid=new_id();self.db.open(rid,{'opening':1000});container,keys=encryption(self.db.backup_snapshot())
        src=self.folder/'evidence.annabackup';src.write_bytes(container);sealed=self.folder/'evidence.sqlite';recover_backup(src,sealed,keys[0])
        before=sealed.read_bytes();info=review_recovery(sealed);e={'version':1,'instance':info['originalInstance'],'id':rid,'kind':'open','operator':self.db.operator,'terminal':self.db.terminal}
        r=check_recovery_operation(sealed,e);self.assertEqual(r['status'],'registrada-na-copia');self.assertFalse(r['replayAllowed']);self.assertNotIn('opening',r)
        self.assertEqual(check_recovery_operation(sealed,{**e,'id':new_id()})['status'],'nao-localizada-na-copia')
        self.assertEqual(check_recovery_operation(sealed,{**e,'terminal':'PDV-02'})['status'],'conflito-de-identificacao')
        with self.assertRaises(RuleError):check_recovery_operation(sealed,{**e,'instance':new_id()})
        with self.assertRaises(RuleError):check_recovery_operation(sealed,{**e,'data':{'customer':'sensitive'}})
        self.assertEqual(sealed.read_bytes(),before)

if __name__=='__main__':unittest.main()
