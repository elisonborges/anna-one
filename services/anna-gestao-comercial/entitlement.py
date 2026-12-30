"""Cryptographically verified offline pilot grant, no production credentials.
The trust anchor must come from a trusted administrator, never from the grant.
Only managed pilot mode uses the guard. Default data remain synthetic.
"""
import base64, json, os, re, time, uuid
from contextlib import closing
from pathlib import Path
from Crypto.Signature import eddsa
from core import RuleError, require
MAX_DAYS=30
MAX_GRANT=4096
SKEW=300
SCOPE=re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
KID=re.compile(r'^[A-Za-z0-9_-]{1,32}$')
PART=re.compile(r'^[A-Za-z0-9_-]+$')
def valid_uuid(v,v4=False):
    if not isinstance(v,str) or not SCOPE.fullmatch(v):return False
    return not v4 or uuid.UUID(v).version==4
def strict_json(raw):
    def pairs(xs):
        obj={}
        for k,v in xs:
            require(k not in obj,'Campos duplicados na concessão.')
            obj[k]=v
        return obj
    try:return json.loads(raw.decode('utf-8'),object_pairs_hook=pairs,parse_constant=lambda x: (_ for _ in ()).throw(ValueError(x)))
    except (UnicodeError,ValueError,TypeError) as e:raise RuleError('Formato de concessão inválido.') from e
def decode(s):
    require(isinstance(s,str) and bool(PART.fullmatch(s)),'Formato de concessão inválido.')
    try:raw=base64.urlsafe_b64decode(s+'='*((-len(s))%4))
    except ValueError as e:raise RuleError('Formato de concessão inválido.') from e
    require(base64.urlsafe_b64encode(raw).decode().rstrip('=')==s,'Codificação não canônica.')
    return raw
def read_public(path):
    try:
        with Path(path).open('rb') as f: obj=strict_json(f.read(1025))
        require(isinstance(obj,dict) and set(obj)=={'kid','publicKey'} and isinstance(obj['kid'],str) and KID.fullmatch(obj['kid']),'Âncora de confiança inválida.')
        raw=decode(obj['publicKey']);require(len(raw)==32,'Chave pública inválida.')
        return obj['kid'],eddsa.import_public_key(raw)
    except (OSError,ValueError,TypeError,KeyError) as e:raise RuleError('Âncora de confiança inválida.') from e
def verify_grant(token,trusted,org,store,instance):
    require(isinstance(token,str) and 1<len(token)<=MAX_GRANT,'Concessão inválida.')
    parts=token.split('.');require(len(parts)==3,'Concessão inválida.')
    h,p,sig=map(decode,parts);header=strict_json(h)
    require(isinstance(header,dict) and header=={'alg':'EdDSA','typ':'ANNA-COMMERCE-GRANT','kid':trusted[0]} and len(sig)==64,'Emissor ou algoritmo não autorizado.')
    try:eddsa.new(trusted[1],'rfc8032').verify(('.'.join(parts[:2])).encode('ascii'),sig)
    except (ValueError,TypeError) as e:raise RuleError('Assinatura da concessão inválida.') from e
    claims=strict_json(p)
    required={'iss','aud','sub','org','store','instance','iat','nbf','exp','jti','mode','role'}
    require(isinstance(claims,dict) and set(claims)==required,'Campos da concessão inválidos.')
    require(claims['iss']=='anna-one-commerce' and claims['aud']=='anna-commerce-pdv' and claims['mode']=='exclusive-pilot' and claims['role']=='master','Finalidade ou perfil não autorizado.')
    require(all(valid_uuid(claims[x],x in ('instance','jti')) for x in ('sub','org','store','instance','jti')),'Identificação inválida.')
    require((claims['org'],claims['store'],claims['instance'])==(org,store,instance),'Concessão pertence a outra organização, loja ou instalação.')
    iat,nbf,exp=(claims[k] for k in ('iat','nbf','exp'))
    require(all(type(x) is int for x in (iat,nbf,exp)) and 0<iat==nbf<exp<=iat+MAX_DAYS*86400,'Vigência inválida.')
    return claims
def database_instance(db):
    with db.connect() as c:
        row=c.execute("SELECT value FROM meta WHERE key='instance'").fetchone();require(row and valid_uuid(row[0],True),'Instalação não identificada.')
        return row[0]
def prepare_managed(db):
    """Create marked isolated scope, never convert a demo/existing unknown database."""
    path=Path(db.path)
    require(all(valid_uuid(x) for x in db.scope),'Organização e loja devem ter identificadores do Portal.')
    try:
        fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600);os.close(fd)
    except OSError as e:raise RuleError('Use um arquivo novo para preparar a instalação gerenciada. Não reutilize banco piloto.') from e
    db.initialize(seed=False)
    with db.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        try:c.execute("INSERT INTO meta VALUES('managed_scope',?)",(json.dumps(list(db.scope),separators=(',',':')),));c.commit()
        except:c.rollback();raise
    return database_instance(db)
def require_managed(db):
    with db.connect() as c:
        row=c.execute("SELECT value FROM meta WHERE key='managed_scope'").fetchone()
        require(row and strict_json(row[0].encode())==list(db.scope),'A instalação não possui o vínculo gerenciado solicitado.')
        stores=c.execute('SELECT org,id FROM stores').fetchall()
        require(len(stores)==1 and tuple(stores[0])==db.scope,'Escopo local incompatível. Banco preservado.')
def prohibit_managed_demo(path):
    """Avoid creating demo scope or seed in a previously managed database."""
    if not Path(path).is_file():return
    import sqlite3
    try:
        with closing(sqlite3.connect(Path(path).resolve().as_uri()+'?mode=ro',uri=True)) as c:
            found=c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").fetchone()
            if found:require(not c.execute("SELECT 1 FROM meta WHERE key='managed_scope'").fetchone(),'Banco gerenciado: use o modo e a concessão da instalação. Nenhum dado alterado.')
    except sqlite3.Error as e:raise RuleError('Banco local não pôde ser conferido. Nenhum dado alterado.') from e
class GrantGuard:
    """Accept only a verified grant and remember latest grant/time in SQLite.
    Expired or rolled back clock preserves reading, backup and closing, blocks new writes.
    Offline revocation cannot be immediate. Device/OS administrator is in trust boundary.
    """
    def __init__(self,db,claims,clock=time.time,token=None,require_active=False):
        self.db,self.claims,self.clock=db,claims,clock
        self.started_wall=int(clock());self.started_mono=time.monotonic()
        with db.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            try:
                previous=c.execute("SELECT value FROM meta WHERE key='managed_grant'").fetchone()
                old=strict_json(previous[0].encode()) if previous else None
                if old:
                    require(claims['sub']==old['sub'],'Concessão de outro responsável. Transferência não habilitada.')
                    require(claims['iat']>old['iat'] or (claims['iat']==old['iat'] and claims['jti']==old['jti']),'Concessão anterior ou concorrente; use a última válida.')
                same=bool(old and old['jti']==claims['jti'])
                saved_clock=c.execute("SELECT value FROM meta WHERE key='managed_clock'").fetchone()
                floor=int(saved_clock[0]) if saved_clock else 0
                if require_active or not same:
                    require(claims['nbf']<=self.started_wall and self.started_wall+SKEW>=floor and max(self.started_wall,floor)<claims['exp'],'Concessão fora da vigência ou relógio incompatível.')
                    require(not (same and old.get('suspended')),'Concessão suspensa; obtenha uma nova autorização.')
                record=json.dumps({'iat':claims['iat'],'jti':claims['jti'],'sub':claims['sub'],'suspended':bool(same and old.get('suspended'))},separators=(',',':'))
                c.execute("INSERT INTO meta VALUES('managed_grant',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(record,))
                if token is not None:c.execute("INSERT INTO meta VALUES('managed_signed_grant',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(token,))
                if not same:c.execute("INSERT INTO meta VALUES(?,?)",('managed_event:'+str(uuid.uuid4()),json.dumps({'event':'renew' if old else 'activate','jti':claims['jti'],'subject':claims['sub'],'at':self.started_wall},separators=(',',':'))))
                c.commit()
            except:c.rollback();raise
    def status(self,write=False):
        wall=int(self.clock());monotonic_floor=self.started_wall+int(time.monotonic()-self.started_mono)
        with self.db.connect() as c:
            if write:c.execute('BEGIN IMMEDIATE')
            row=c.execute("SELECT value FROM meta WHERE key='managed_clock'").fetchone()
            previous=int(row[0]) if row else 0
            now=max(wall,monotonic_floor,previous)
            record=c.execute("SELECT value FROM meta WHERE key='managed_grant'").fetchone()
            latest=strict_json(record[0].encode()) if record else {}
            suspended=latest.get('jti')==self.claims['jti'] and bool(latest.get('suspended'))
            active=latest.get('jti')==self.claims['jti'] and not suspended and wall+SKEW>=max(monotonic_floor,previous) and self.claims['nbf']<=now<self.claims['exp']
            if write:
                if active:c.execute("INSERT INTO meta VALUES('managed_clock',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(str(now),))
                c.commit()
        return {'mode':'managed-pilot','active':active,'expiresAt':self.claims['exp'],'readOnly':not active,'suspended':suspended}

    def suspend(self):
        with self.db.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            try:
                row=c.execute("SELECT value FROM meta WHERE key='managed_grant'").fetchone()
                record=strict_json(row[0].encode()) if row else {}
                require(record.get('jti')==self.claims['jti'],'Autorização já substituída; atualize o servidor.')
                already=bool(record.get('suspended'));record['suspended']=True
                c.execute("UPDATE meta SET value=? WHERE key='managed_grant'",(json.dumps(record,separators=(',',':')),))
                if not already:c.execute("INSERT INTO meta VALUES(?,?)",('managed_event:'+str(uuid.uuid4()),json.dumps({'event':'suspend','jti':self.claims['jti'],'subject':self.claims['sub'],'at':int(self.clock())},separators=(',',':'))))
                c.commit()
            except:c.rollback();raise
        return self.status()
def activate_grant(db,token,trusted,clock=time.time,require_active=False):
    claims=verify_grant(token,trusted,*db.scope,database_instance(db))
    return GrantGuard(db,claims,clock=clock,token=token,require_active=require_active)
def stored_grant(db):
    with db.connect() as c:
        row=c.execute("SELECT value FROM meta WHERE key='managed_signed_grant'").fetchone()
        require(row and isinstance(row[0],str),'Nenhuma autorização salva. Forneça o arquivo inicial.')
        return row[0]
