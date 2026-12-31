"""Isolated inter-store synchronization laboratory, not a production transport.
Only synthetic lab-* organization/store scopes. Read-only daily summaries from
source DB; separate durable queue and collector. No source database mutation.
"""
import base64, hashlib, json, re, sqlite3, uuid
from contextlib import closing,contextmanager
from datetime import date, datetime, timezone
from pathlib import Path
from Crypto.PublicKey import ECC
from Crypto.Signature import eddsa
from core import Database, day_range

SCHEMA='anna.commerce.lab.daily-summary.v1';ACK='anna.commerce.lab.daily-ack.v1'
METRICS={'sales','grossCents','returns','refundedCents','netCents'}
MAX=10**15
class SyncError(ValueError): pass

def require(ok,message):
    if not ok:raise SyncError(message)
def canonical(x):return json.dumps(x,ensure_ascii=True,sort_keys=True,separators=(',',':'),allow_nan=False).encode('ascii')
def digest(x):return hashlib.sha256(canonical(x)).hexdigest()
def now():return datetime.now(timezone.utc).isoformat(timespec='milliseconds')
def lab_scope(x):return isinstance(x,str) and re.fullmatch(r'lab-[a-z0-9-]{1,40}',x) is not None
def valid_instance(x):
    try:return isinstance(x,str) and str(uuid.UUID(x))==x and uuid.UUID(x).version==4
    except (ValueError,TypeError):return False
def valid_day(x):
    try:return isinstance(x,str) and date.fromisoformat(x).isoformat()==x
    except (ValueError,TypeError):return False
def public_key(key):return key.public_key().export_key(format='raw')
def new_lab_key():return ECC.generate(curve='Ed25519')
def sign(payload,key):
    require(key.has_private(),'Chave de assinatura de laboratório necessária.')
    return {'payload':payload,'signature':base64.b64encode(eddsa.new(key,'rfc8032').sign(canonical(payload))).decode('ascii')}
def verify(envelope,key):
    require(isinstance(envelope,dict) and set(envelope)=={'payload','signature'} and isinstance(envelope['payload'],dict),'Envelope inválido.')
    sig=envelope['signature'];require(isinstance(sig,str) and len(sig)==88,'Assinatura inválida.')
    try:
        raw=base64.b64decode(sig,validate=True);require(len(raw)==64 and base64.b64encode(raw).decode('ascii')==sig,'Assinatura inválida.')
        eddsa.new(eddsa.import_public_key(key),'rfc8032').verify(canonical(envelope['payload']),raw)
    except (TypeError,ValueError) as e:raise SyncError('Assinatura inválida.') from e
    return envelope['payload']
def validate_metrics(m):
    require(isinstance(m,dict) and set(m)==METRICS,'Campos do resumo inválidos.')
    require(all(type(m[k]) is int and 0<=m[k]<=MAX for k in METRICS-{'netCents'}),'Valor do resumo inválido.')
    require(type(m['netCents']) is int and m['netCents']==m['grossCents']-m['refundedCents'],'Valor líquido incompatível.')
    return m
def validate_payload(p):
    require(isinstance(p,dict) and set(p)=={'schema','organization','store','instance','day','revision','observedAt','metrics'} and p['schema']==SCHEMA,'Contrato de sincronização inválido.')
    require(lab_scope(p['organization']) and lab_scope(p['store']) and valid_instance(p['instance']) and valid_day(p['day']),'Escopo fictício inválido.')
    require(type(p['revision']) is int and 1<=p['revision']<=10**9,'Revisão inválida.')
    try:ts=datetime.fromisoformat(p['observedAt']);require(ts.tzinfo is not None and ts.utcoffset().total_seconds()==0 and len(p['observedAt'])<=35,'Data do resumo inválida.')
    except (ValueError,TypeError,AttributeError) as e:raise SyncError('Data do resumo inválida.') from e
    validate_metrics(p['metrics']);return p

def source_identity(db,c):
    require(not c.execute("SELECT 1 FROM meta WHERE key='managed_scope'").fetchone(),'Base gerenciada não permitida no laboratório.')
    scopes=c.execute('SELECT org,id FROM stores').fetchall();require(len(scopes)==1 and tuple(scopes[0])==db.scope,'Base de teste deve conter uma única unidade.')
    instance=c.execute("SELECT value FROM meta WHERE key='instance'").fetchone()[0];require(valid_instance(instance),'Instalação de teste inválida.')
    return instance

def source_snapshot(db,day):
    require(all(lab_scope(x) for x in db.scope) and valid_day(day) and Path(db.path).is_file(),'Somente base e data fictícias de laboratório.')
    a,b=day_range(day,day)
    # Read one consistent SQLite snapshot; do not export the existing outbox,
    # customer, operator, product, payment method, or sale detail.
    with db.connect() as c:
        c.execute('BEGIN');instance=source_identity(db,c)
        n,g=c.execute('SELECT count(*),COALESCE(sum(total),0) FROM sales WHERE org=? AND store=? AND created_at>=? AND created_at<?',(*db.scope,a,b)).fetchone()
        rn,rg=c.execute('SELECT count(*),COALESCE(sum(total),0) FROM returns WHERE org=? AND store=? AND at>=? AND at<?',(*db.scope,a,b)).fetchone()
        metrics={'sales':n,'grossCents':g,'returns':rn,'refundedCents':rg,'netCents':g-rg};validate_metrics(metrics)
        return instance,metrics

@contextmanager
def connection(path):
    with closing(sqlite3.connect(path,timeout=10,isolation_level=None)) as c:
        c.row_factory=sqlite3.Row;c.execute('PRAGMA foreign_keys=ON');c.execute('PRAGMA busy_timeout=10000');c.execute('PRAGMA synchronous=FULL')
        yield c

def ensure_lab_storage(c,allowed):
    names={r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
    require(not names or names==set(allowed),'Arquivo não pertence a este laboratório; preservado.')

class Queue:
    def __init__(self,path,db,key,collector_public):
        require(Path(path).resolve()!=Path(db.path).resolve(),'Fila deve ser arquivo separado da base de vendas.')
        require(all(lab_scope(x) for x in db.scope) and Path(db.path).is_file(),'Fila exclusiva do laboratório.')
        with db.connect() as source:self.instance=source_identity(db,source)
        self.path,self.db,self.key,self.collector_public=str(path),db,key,collector_public
        with connection(self.path) as c:
            ensure_lab_storage(c,('lab_queue','lab_queue_binding'));c.execute('BEGIN IMMEDIATE')
            c.execute('CREATE TABLE IF NOT EXISTS lab_queue_binding(id INTEGER PRIMARY KEY CHECK(id=1),org TEXT NOT NULL,store TEXT NOT NULL,instance TEXT NOT NULL,public_key BLOB NOT NULL,collector_key BLOB NOT NULL)')
            binding=(*db.scope,self.instance,public_key(key),collector_public)
            row=c.execute('SELECT org,store,instance,public_key,collector_key FROM lab_queue_binding WHERE id=1').fetchone()
            if row:require(tuple(row)==binding,'Fila pertence a outra instalação ou chave; preserve o arquivo.')
            else:c.execute('INSERT INTO lab_queue_binding VALUES(1,?,?,?,?,?)',binding)
            c.execute('CREATE TABLE IF NOT EXISTS lab_queue(org TEXT NOT NULL,store TEXT NOT NULL,instance TEXT NOT NULL,day TEXT NOT NULL,revision INTEGER NOT NULL,metrics_digest TEXT NOT NULL,digest TEXT NOT NULL,envelope TEXT NOT NULL,ack TEXT,PRIMARY KEY(org,store,instance,day,revision))');c.commit()
    def prepare(self,day):
        with connection(self.path) as c:
            c.execute('BEGIN IMMEDIATE');instance,metrics=source_snapshot(self.db,day);require(instance==self.instance,'Instalação alterada; fila preservada.');scope=(*self.db.scope,instance,day);last=c.execute('SELECT * FROM lab_queue WHERE org=? AND store=? AND instance=? AND day=? ORDER BY revision DESC LIMIT 1',scope).fetchone()
            md=digest(metrics)
            if last and last['metrics_digest']==md:c.commit();return json.loads(last['envelope'])
            revision=(last['revision']+1) if last else 1
            p={'schema':SCHEMA,'organization':scope[0],'store':scope[1],'instance':instance,'day':day,'revision':revision,'observedAt':now(),'metrics':metrics};validate_payload(p);env=sign(p,self.key)
            c.execute('INSERT INTO lab_queue VALUES(?,?,?,?,?,?,?,?,NULL)',(*scope,revision,md,digest(p),canonical(env).decode()));c.commit();return env
    def pending(self,limit=50):
        require(type(limit) is int and 1<=limit<=50,'Limite de lote inválido.')
        with connection(self.path) as c:
            return [json.loads(r[0]) for r in c.execute('SELECT envelope FROM lab_queue WHERE org=? AND store=? AND instance=? AND ack IS NULL ORDER BY day,revision LIMIT ?',(*self.db.scope,self.instance,limit))]
    def acknowledge(self,env,ack):
        p=validate_payload(env['payload']);a=verify(ack,self.collector_public)
        expected={'schema':ACK,**{k:p[k] for k in ('organization','store','instance','day','revision')},'digest':digest(p)}
        require(set(a)==set(expected)|{'status','receivedAt'} and all(a[k]==v for k,v in expected.items()) and a['status'] in ('accepted','stale') and isinstance(a['receivedAt'],str),'Confirmação central incompatível.')
        require((p['organization'],p['store'])==self.db.scope,'Confirmação pertence a outra loja.')
        with connection(self.path) as c:
            c.execute('BEGIN IMMEDIATE');r=c.execute('SELECT digest,ack FROM lab_queue WHERE org=? AND store=? AND instance=? AND day=? AND revision=?',(*self.db.scope,p['instance'],p['day'],p['revision'])).fetchone();require(r and r['digest']==a['digest'],'Operação não encontrada na fila.')
            if r['ack']:require(r['ack']==canonical(ack).decode(),'Confirmação divergente.')
            else:c.execute('UPDATE lab_queue SET ack=? WHERE org=? AND store=? AND instance=? AND day=? AND revision=?',(canonical(ack).decode(),*self.db.scope,p['instance'],p['day'],p['revision']))
            c.commit()
        return a['status']
    def flush(self,transport,limit=50):
        confirmed=0
        for envelope in self.pending(limit):
            # An exception or lost response leaves the original exact envelope pending.
            self.acknowledge(envelope,transport(envelope));confirmed+=1
        return confirmed

class Collector:
    def __init__(self,path,key):
        self.path,self.key=str(path),key
        with connection(self.path) as c:
            ensure_lab_storage(c,('lab_registry','lab_receipts','lab_latest'));c.executescript('''BEGIN IMMEDIATE;CREATE TABLE IF NOT EXISTS lab_registry(org TEXT NOT NULL,store TEXT NOT NULL,instance TEXT NOT NULL UNIQUE,public_key BLOB NOT NULL,active INTEGER NOT NULL CHECK(active IN (0,1)),PRIMARY KEY(org,store));
CREATE TABLE IF NOT EXISTS lab_receipts(org TEXT NOT NULL,store TEXT NOT NULL,instance TEXT NOT NULL,day TEXT NOT NULL,revision INTEGER NOT NULL,digest TEXT NOT NULL,ack TEXT NOT NULL,PRIMARY KEY(org,store,instance,day,revision));
CREATE TABLE IF NOT EXISTS lab_latest(org TEXT NOT NULL,store TEXT NOT NULL,instance TEXT NOT NULL,day TEXT NOT NULL,revision INTEGER NOT NULL,metrics TEXT NOT NULL,observed_at TEXT NOT NULL,PRIMARY KEY(org,store,day));COMMIT;''')
    def enroll(self,organization,store,instance,public):
        require(lab_scope(organization) and lab_scope(store) and valid_instance(instance) and isinstance(public,bytes) and len(public)==32,'Cadastro fictício inválido.')
        try:eddsa.import_public_key(public)
        except ValueError as e:raise SyncError('Chave pública inválida.') from e
        with connection(self.path) as c:
            try:c.execute('INSERT INTO lab_registry VALUES(?,?,?,?,1)',(organization,store,instance,public))
            except sqlite3.IntegrityError as e:raise SyncError('Loja já possui instalação cadastrada ou identificador em conflito.') from e
    def revoke(self,organization,store):
        with connection(self.path) as c:c.execute('UPDATE lab_registry SET active=0 WHERE org=? AND store=?',(organization,store))
    def ingest(self,envelope):
        require(isinstance(envelope,dict) and 'payload' in envelope,'Envelope inválido.');p=validate_payload(envelope['payload']);scope=(p['organization'],p['store'],p['instance']);ident=(*scope,p['day'],p['revision']);hashed=digest(p)
        with connection(self.path) as c:
            c.execute('BEGIN IMMEDIATE');reg=c.execute('SELECT * FROM lab_registry WHERE org=? AND store=? AND instance=? AND active=1',scope).fetchone();require(reg,'Instalação não autorizada ou revogada.')
            verify(envelope,reg['public_key']);old=c.execute('SELECT digest,ack FROM lab_receipts WHERE org=? AND store=? AND instance=? AND day=? AND revision=?',ident).fetchone()
            if old:
                require(old['digest']==hashed,'Revisão já utilizada com conteúdo diferente.');c.commit();return json.loads(old['ack'])
            latest=c.execute('SELECT revision FROM lab_latest WHERE org=? AND store=? AND day=?',(*scope[:2],p['day'])).fetchone();status='stale' if latest and latest['revision']>=p['revision'] else 'accepted'
            a={'schema':ACK,**{k:p[k] for k in ('organization','store','instance','day','revision')},'digest':hashed,'status':status,'receivedAt':now()};ack=sign(a,self.key)
            c.execute('INSERT INTO lab_receipts VALUES(?,?,?,?,?,?,?)',(*ident,hashed,canonical(ack).decode()))
            if status=='accepted':c.execute('INSERT INTO lab_latest VALUES(?,?,?,?,?,?,?) ON CONFLICT(org,store,day) DO UPDATE SET instance=excluded.instance,revision=excluded.revision,metrics=excluded.metrics,observed_at=excluded.observed_at',(*scope,p['day'],p['revision'],canonical(p['metrics']).decode(),p['observedAt']))
            c.commit();return ack
    def dashboard(self,authorized_org,requested_org,day):
        # Fixture trust boundary; real Portal authorization is not implemented here.
        require(lab_scope(authorized_org) and authorized_org==requested_org and valid_day(day),'Organização não autorizada.')
        with connection(self.path) as c:
            rows=[{'store':r['store'],'revision':r['revision'],'observedAt':r['observed_at'],**json.loads(r['metrics'])} for r in c.execute('SELECT store,revision,metrics,observed_at FROM lab_latest WHERE org=? AND day=? ORDER BY store',(authorized_org,day))]
        return {'organization':authorized_org,'day':day,'stores':rows,'total':{k:sum(r[k] for r in rows) for k in sorted(METRICS)},'synthetic':True}
