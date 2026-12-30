"""Independent encrypted backup recovery. Never starts a server or changes an active database."""
import argparse,base64,binascii,getpass,json,os,re,sqlite3,struct,tempfile
from pathlib import Path
from datetime import datetime
from contextlib import closing
from Crypto.Cipher import AES
from core import Database,RuleError,require,MAX_BACKUP_BYTES,ORG,STORE
MAGIC=b'ANNA-COMMERCE-BACKUP-V1\n'
FORMAT='anna-commerce-backup-v1'

def un64(value,length):
    require(isinstance(value,str) and re.fullmatch(r'[A-Za-z0-9_-]+',value) and len(value)<=128,'Cabeçalho ou chave inválida.')
    try:raw=base64.urlsafe_b64decode(value+'='*((4-len(value)%4)%4))
    except (ValueError,binascii.Error):raise RuleError('Cabeçalho ou chave inválida.')
    require(len(raw)==length and base64.urlsafe_b64encode(raw).decode().rstrip('=')==value,'Cabeçalho ou chave inválida.')
    return raw

def decrypt_container(container,recovery_key):
    require(isinstance(container,bytes) and len(MAGIC)+4+16<len(container)<=MAX_BACKUP_BYTES+4096 and container.startswith(MAGIC),'Arquivo não é uma cópia AnnA Commerce válida.')
    length=struct.unpack_from('>I',container,len(MAGIC))[0];offset=len(MAGIC)+4+length
    require(0<length<=2048 and len(container)>offset+16,'Cabeçalho inválido.')
    try:h=json.loads(container[len(MAGIC)+4:offset].decode('utf-8'))
    except (UnicodeError,ValueError):raise RuleError('Cabeçalho inválido.')
    require(isinstance(h,dict) and h.get('format')==FORMAT and h.get('kind')=='sqlite','Cópia de demonstração não pode ser restaurada como PDV local.')
    created=h.get('createdAt');require(isinstance(created,str) and len(created)<=32,'Data da cópia inválida.')
    try:datetime.fromisoformat(created)
    except ValueError:raise RuleError('Data da cópia inválida.')
    slots=h.get('slots');require(isinstance(slots,list) and len(slots)==2 and all(isinstance(s,dict) for s in slots),'Cabeçalho inválido.')
    data_iv=un64(h.get('dataIV'),12);pairs=[(un64(s.get('iv'),12),un64(s.get('wrapped'),48)) for s in slots]
    require(isinstance(recovery_key,str) and re.fullmatch(r'AC1-[A-Za-z0-9_-]{43}',recovery_key.strip()),'Informe uma chave de recuperação completa.')
    raw_key=bytearray(un64(recovery_key.strip()[4:],32));data_key=None
    frame=json.dumps({'format':FORMAT,'kind':'sqlite','createdAt':created},separators=(',',':'),ensure_ascii=False).encode()
    try:
        for i,(iv,wrapped) in enumerate(pairs):
            try:
                c=AES.new(raw_key,AES.MODE_GCM,nonce=iv,mac_len=16);c.update(frame+f'|slot:{i}'.encode())
                data_key=bytearray(c.decrypt_and_verify(wrapped[:-16],wrapped[-16:]));break
            except ValueError:continue
        require(data_key is not None and len(data_key)==32,'Chave incorreta ou cópia danificada.')
        c=AES.new(data_key,AES.MODE_GCM,nonce=data_iv,mac_len=16);c.update(frame+b'|data')
        try:raw=c.decrypt_and_verify(container[offset:-16],container[-16:])
        except ValueError:raise RuleError('Cópia danificada ou alterada.')
        require(100<=len(raw)<=MAX_BACKUP_BYTES and raw.startswith(b'SQLite format 3\x00'),'Banco de recuperação inválido.')
        return raw,created
    finally:
        raw_key[:]=b'\0'*len(raw_key)
        if data_key is not None:data_key[:]=b'\0'*len(data_key)

def recover_backup(source,output,recovery_key,org=ORG,store=STORE):
    source=Path(source).resolve();dest=Path(output).absolute()
    require(source.is_file() and source.stat().st_size<=MAX_BACKUP_BYTES+4096,'Arquivo inexistente ou acima do limite.')
    require(dest.suffix.lower()=='.sqlite' and not dest.exists() and not dest.is_symlink() and source!=dest.resolve(),'Escolha novo arquivo .sqlite que não exista. Nenhuma base será sobrescrita.')
    require(dest.parent.is_dir(),'Escolha uma pasta de destino existente e protegida.')
    with source.open('rb') as fd:container=fd.read(MAX_BACKUP_BYTES+4097)
    raw,created=decrypt_container(container,recovery_key);temp=None;created_dest=False
    try:
        with tempfile.NamedTemporaryFile(dir=dest.parent,prefix='.anna-recovery-',suffix='.tmp',delete=False) as f:
            temp=Path(f.name);f.write(raw);f.flush();os.fsync(f.fileno())
        db=Database(dest,org=org,store=store);report=db._inspect_backup(temp,compare_active=False)
        with closing(sqlite3.connect(temp)) as c:
            c.execute('PRAGMA journal_mode=DELETE');c.execute("INSERT INTO meta(key,value) VALUES('recovery_pending','1') ON CONFLICT(key) DO UPDATE SET value='1'")
            c.commit();require(c.execute('PRAGMA integrity_check').fetchone()[0]=='ok','Cópia de recuperação inconsistente.')
        # Exclusive creation, including a destination appearing after validation. Never replace anything.
        with os.fdopen(os.open(dest,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as out:
            created_dest=True
            with temp.open('rb') as inp:
                for piece in iter(lambda:inp.read(1024*1024),b''):out.write(piece)
            out.flush();os.fsync(out.fileno())
        db._inspect_backup(dest,compare_active=False)
        return {**report,'createdAt':created,'file':dest.name,'activationRequired':True,'activeDatabaseChanged':False}
    except Exception:
        if created_dest and dest.is_file():dest.unlink()
        raise
    finally:
        if temp and temp.exists():temp.unlink()

def main():
    p=argparse.ArgumentParser(description='Recuperação independente AnnA Commerce — cópia separada, sem ativar servidor.')
    p.add_argument('--input',type=Path);p.add_argument('--output',type=Path);p.add_argument('--organization');p.add_argument('--store')
    a=p.parse_args()
    try:
        if a.input is None and not a.organization and not a.store:
            a.organization=input('Organização gerenciada (Enter para demonstração): ').strip() or None
            if a.organization:a.store=input('Loja gerenciada: ').strip() or None
        require(bool(a.organization)==bool(a.store),'Informe organização e loja juntas, quando o piloto for gerenciado.')
        src=a.input or Path(input('Arquivo .annabackup: ').strip().strip('"'))
        dst=a.output or Path(input('Novo arquivo .sqlite (não existente): ').strip().strip('"'))
        key=getpass.getpass('Uma das chaves de recuperação: ')
        result=recover_backup(src,dst,key,a.organization or ORG,a.store or STORE)
        print(json.dumps(result,ensure_ascii=False));print('Cópia verificada e bloqueada para retomada. O servidor original não foi alterado.')
    except (RuleError,OSError,UnicodeError) as e:p.error(str(e))
if __name__=='__main__':main()
