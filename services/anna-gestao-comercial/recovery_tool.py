"""Independent encrypted backup recovery. Never starts a server or changes an active database."""
import argparse,base64,binascii,getpass,json,os,re,sqlite3,struct,tempfile,shutil,hashlib
from pathlib import Path
from datetime import datetime
from contextlib import closing
from Crypto.Cipher import AES
from core import Database,RuleError,require,MAX_BACKUP_BYTES,ORG,STORE,new_id,now,integer,txt,request_id,ident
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
            c.execute("INSERT INTO meta(key,value) VALUES('recovery_backup_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(created,));c.commit();require(c.execute('PRAGMA integrity_check').fetchone()[0]=='ok','Cópia de recuperação inconsistente.')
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


def review_recovery(path,org=ORG,store=STORE):
    path=Path(path).absolute()
    require(path.is_file() and not path.is_symlink() and path.stat().st_size<=MAX_BACKUP_BYTES,'Escolha uma cópia de recuperação selada.')
    require(not any(Path(str(path)+suffix).exists() for suffix in ('-wal','-shm','-journal')),'A cópia precisa estar desligada e sem arquivos de transação pendentes.')
    db=Database(path,org=org,store=store)
    report=db._inspect_backup(path,compare_active=False)
    with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro&immutable=1',uri=True)) as c:
        c.execute('PRAGMA query_only=ON')
        meta=dict(c.execute("SELECT key,value FROM meta WHERE key IN ('instance','recovery_pending','recovery_backup_at','managed_scope')"))
        require(meta.get('recovery_pending')=='1','Somente uma cópia de recuperação selada pode ser conferida.')
        require(c.execute('SELECT org,id FROM stores').fetchall()==[(org,store)],'Cópia com múltiplos escopos: revisão especializada necessária.')
        rows=c.execute('SELECT id,terminal,operator FROM shifts WHERE org=? AND store=? AND closed_at IS NULL ORDER BY opened_at,id LIMIT 101',(org,store)).fetchall()
        require(len(rows)<=100,'Mais de 100 caixas abertos: revisão especializada necessária.')
        c.row_factory=sqlite3.Row
        details=[]
        for sid,terminal,operator in rows:
            r=Database(path,org,store,terminal=terminal,operator=operator).report(c,sid)
            details.append({k:r[k] for k in ('shift','terminal','operator','opening','openedAt','sales','methods','supplies','withdrawals','refundMethods','creditReceiptMethods','openingReversalMethods','expected')})
        shifts=len(details)
        last_sale=c.execute('SELECT max(created_at) FROM sales WHERE org=? AND store=?',(org,store)).fetchone()[0]
        managed='managed_scope' in meta or (org,store)!=(ORG,STORE)
        return {'integrity':report['integrity'],'format':report['format'],'counts':report['counts'],'backupAt':meta.get('recovery_backup_at'),'lastSaleAt':last_sale,'openShifts':shifts,'shiftDetails':details,'managedPilot':managed,'canPrepareDemo':not managed and shifts==0,'activationRequired':True,'originalInstance':meta['instance']}

def check_recovery_operation(path,evidence,org=ORG,store=STORE):
    """Locate exact operation evidence in sealed backup without replaying or exposing payloads."""
    report=review_recovery(path,org,store)
    require(isinstance(evidence,dict) and set(evidence)=={'version','instance','id','kind','operator','terminal'} and type(evidence['version']) is int and evidence['version']==1,'Comprovante de conferência inválido.')
    require(evidence['instance']==report['originalInstance'],'Comprovante pertence a outra instalação.')
    rid=request_id(evidence['id']);kind=ident(evidence['kind']);operator=ident(evidence['operator']);terminal=ident(evidence['terminal'])
    with closing(sqlite3.connect(Path(path).resolve().as_uri()+'?mode=ro&immutable=1',uri=True)) as c:
        c.execute('PRAGMA query_only=ON')
        row=c.execute('SELECT cmd.kind,a.kind,a.actor,a.terminal,a.at FROM commands cmd LEFT JOIN audit a ON a.org=cmd.org AND a.store=cmd.store AND a.id=cmd.id WHERE cmd.org=? AND cmd.store=? AND cmd.id=?',(org,store,rid)).fetchone()
    if row is None:return {'id':rid,'status':'nao-localizada-na-copia','replayAllowed':False,'note':'Ausência no backup não comprova ausência no servidor anterior. Confira comprovantes e registros posteriores.'}
    if tuple(row[:4])!=(kind,kind,operator,terminal):return {'id':rid,'status':'conflito-de-identificacao','replayAllowed':False,'note':'Identificação divergente. Não reenvie.'}
    return {'id':rid,'status':'registrada-na-copia','kind':kind,'recordedAt':row[4],'replayAllowed':False,'note':'Registro local encontrado. Não comprova liquidação eletrônica ou aceite fiscal.'}

def reconcile_demo_shifts(source,output,readings,*,original_isolated=False,operations_reconciled=False):
    """Close only explicitly measured synthetic shifts in a NEW sealed copy."""
    require(original_isolated is True and operations_reconciled is True,'Confirme o isolamento do original e a conciliação das operações pendentes.')
    source=Path(source).absolute();dest=Path(output).absolute()
    require(source.is_file() and not source.is_symlink() and source.stat().st_size<=MAX_BACKUP_BYTES,'Escolha uma cópia selada válida.')
    with source.open('rb') as f:digest=hashlib.file_digest(f,'sha256').hexdigest()
    review=review_recovery(source)
    require(not review['managedPilot'] and review['openShifts']>0,'Somente demonstração com caixa aberto; instalação gerenciada permanece selada.')
    shifts={row['shift']:row for row in review['shiftDetails']}
    require(isinstance(readings,list) and len(readings)==len(shifts),'Informe uma conferência para cada caixa aberto.')
    readings_by_shift={}
    for r in readings:
        require(isinstance(r,dict) and isinstance(r.get('shift'),str) and r['shift'] in shifts and r['shift'] not in readings_by_shift,'Caixa desconhecido ou duplicado.')
        readings_by_shift[r['shift']]={'counted':integer(r.get('counted')),'reason':txt(r.get('reason'),'Motivo da conferência',240)}
    require(dest.suffix.lower()=='.sqlite' and not dest.exists() and not dest.is_symlink() and dest.parent.is_dir(),'Escolha novo arquivo .sqlite em pasta protegida.')
    temp=None;created=False
    try:
        with tempfile.NamedTemporaryFile(dir=dest.parent,prefix='.anna-reconcile-',suffix='.tmp',delete=False) as f:
            temp=Path(f.name)
            with source.open('rb') as inp:shutil.copyfileobj(inp,f)
            f.flush();os.fsync(f.fileno())
        with temp.open('rb') as f:copied=hashlib.file_digest(f,'sha256').hexdigest()
        require(copied==digest and review_recovery(temp)==review,'Cópia mudou durante a conferência.')
        results=[]
        for sid,row in shifts.items():
            reading=readings_by_shift[sid];db=Database(temp,terminal=row['terminal'],operator=row['operator'])
            operation=new_id()
            result=db.close(operation,{'shift':sid,'counted':reading['counted']})
            results.append({'shift':sid,'terminal':row['terminal'],'expected':result['expected'],'counted':result['counted'],'difference':result['difference'],'reason':reading['reason'],'operation':operation})
        with closing(sqlite3.connect(temp)) as c:
            c.execute('INSERT INTO meta(key,value) VALUES(?,?)',('recovery_reconciliation:'+new_id(),json.dumps({'at':now(),'demoOnly':True,'originalIsolatedConfirmed':True,'operationsReconciledConfirmed':True,'shifts':results},separators=(',',':'),ensure_ascii=False)))
            c.commit()
        verified=review_recovery(temp)
        require(verified['openShifts']==0 and verified['counts']==review['counts'],'Conferência não preservou os registros.')
        with os.fdopen(os.open(dest,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as out:
            created=True
            with temp.open('rb') as inp:shutil.copyfileobj(inp,out)
            out.flush();os.fsync(out.fileno())
        require(review_recovery(dest)==verified,'Cópia final inconsistente.')
        return {'reconciled':results,'sourcePreserved':True,'stillSealed':True,'demoOnly':True,'serverStarted':False}
    except Exception:
        if created and dest.is_file():dest.unlink()
        raise
    finally:
        if temp and temp.exists():temp.unlink()

def prepare_demo_resume(source,output,*,original_isolated=False,operations_reconciled=False):
    require(original_isolated is True and operations_reconciled is True,'Confirme o desligamento e isolamento do original e a conferência das operações pendentes.')
    source=Path(source).absolute();dest=Path(output).absolute()
    require(source.is_file() and not source.is_symlink() and source.stat().st_size<=MAX_BACKUP_BYTES,'Escolha uma cópia selada válida.')
    with source.open('rb') as f:digest=hashlib.file_digest(f,'sha256').hexdigest()
    review=review_recovery(source)
    require(review['canPrepareDemo'],'Retomada gerenciada ou com caixa aberto exige conferência e autorização especializada; cópia permanece selada.')
    require(dest.suffix.lower()=='.sqlite' and not dest.exists() and not dest.is_symlink() and dest.parent.is_dir(),'Escolha um novo arquivo .sqlite, em pasta protegida.')
    temp=None;created=False
    try:
        with tempfile.NamedTemporaryFile(dir=dest.parent,prefix='.anna-resume-',suffix='.tmp',delete=False) as f:
            temp=Path(f.name)
            with source.open('rb') as inp:shutil.copyfileobj(inp,f)
            f.flush();os.fsync(f.fileno())
        with temp.open('rb') as f:copied=hashlib.file_digest(f,'sha256').hexdigest()
        require(copied==digest and review_recovery(temp)==review,'A cópia mudou durante a leitura. Faça nova conferência.')
        instance=new_id()
        with closing(sqlite3.connect(temp)) as c:
            c.execute('BEGIN IMMEDIATE')
            c.execute("UPDATE meta SET value=? WHERE key='instance'",(instance,))
            c.execute("DELETE FROM meta WHERE key='recovery_pending'")
            c.execute("INSERT INTO meta(key,value) VALUES(?,?)",('recovery_event:'+new_id(),json.dumps({'originalInstance':review['originalInstance'],'recoveredAt':now(),'backupAt':review['backupAt'],'originalIsolatedConfirmed':True,'operationsReconciledConfirmed':True,'demoOnly':True},separators=(',',':'))))
            c.commit()
        Database(temp)._inspect_backup(temp,compare_active=False)
        with os.fdopen(os.open(dest,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as out:
            created=True
            with temp.open('rb') as inp:shutil.copyfileobj(inp,out)
            out.flush();os.fsync(out.fileno())
        Database(dest)._inspect_backup(dest,compare_active=False)
        return {'newInstance':instance,'sourcePreserved':True,'demoOnly':True,'serverStarted':False}
    except Exception:
        if created and dest.is_file():dest.unlink()
        raise
    finally:
        if temp and temp.exists():temp.unlink()

def main():
    p=argparse.ArgumentParser(description='Recuperação independente AnnA Commerce — cópia separada, sem ativar servidor.')
    p.add_argument('--review',type=Path);p.add_argument('--operation-evidence',type=Path);p.add_argument('--prepare-demo',type=Path);p.add_argument('--reconcile-demo',type=Path);p.add_argument('--input',type=Path);p.add_argument('--output',type=Path);p.add_argument('--organization');p.add_argument('--store')
    a=p.parse_args()
    try:
        require(not a.operation_evidence or (a.review and not a.prepare_demo and not a.reconcile_demo),'Comprovante exige --review, somente leitura.')
        if a.review or a.prepare_demo or a.reconcile_demo:
            require(sum(bool(x) for x in (a.review,a.prepare_demo,a.reconcile_demo))==1,'Escolha uma única operação.')
            require(bool(a.organization)==bool(a.store),'Informe organização e loja juntas.')
            result=review_recovery(a.review or a.prepare_demo or a.reconcile_demo,a.organization or ORG,a.store or STORE)
            if a.operation_evidence:
                require(a.operation_evidence.is_file() and a.operation_evidence.stat().st_size<=4096,'Comprovante inexistente ou muito grande.')
                try:evidence=json.loads(a.operation_evidence.read_text(encoding='utf-8'))
                except (ValueError,UnicodeError):raise RuleError('Comprovante inválido.')
                print(json.dumps(check_recovery_operation(a.review,evidence,a.organization or ORG,a.store or STORE),ensure_ascii=False,indent=2))
                return
            print(json.dumps(result,ensure_ascii=False,indent=2))
            if a.reconcile_demo:
                require(not result['managedPilot'] and result['openShifts']>0,'Somente demonstração com caixas abertos.')
                isolated=input('Digite ORIGINAL ISOLADO se o servidor antigo está desligado e isolado: ').strip()=='ORIGINAL ISOLADO'
                reconciled=input('Digite OPERACOES CONFERIDAS após conferir as operações posteriores ao backup e os comprovantes externos: ').strip()=='OPERACOES CONFERIDAS'
                require(isolated and reconciled,'Conferência cancelada; nenhuma cópia alterada.')
                readings=[]
                for shift in result['shiftDetails']:
                    print('Caixa',shift['terminal'],'| esperado (centavos):',shift['expected'])
                    value=input('Dinheiro efetivamente contado (centavos, 0 permitido): ').strip()
                    require(bool(re.fullmatch(r'[0-9]{1,9}',value)),'Valor em centavos inválido.')
                    readings.append({'shift':shift['shift'],'counted':int(value),'reason':input('Motivo/observação da conferência: ')})
                dst=a.output or Path(input('Novo arquivo .sqlite selado (não existente): ').strip().strip('"'))
                print(json.dumps(reconcile_demo_shifts(a.reconcile_demo,dst,readings,original_isolated=isolated,operations_reconciled=reconciled),ensure_ascii=False,indent=2))
            if a.prepare_demo:
                require(result['canPrepareDemo'],'Cópia permanece selada. Caixas abertos ou instalação gerenciada exigem revisão especializada.')
                isolated=input('Digite ORIGINAL ISOLADO se o servidor antigo está desligado e isolado: ').strip()=='ORIGINAL ISOLADO'
                reconciled=input('Digite OPERACOES CONFERIDAS se não existem operações pendentes ou pagamentos sem conciliação: ').strip()=='OPERACOES CONFERIDAS'
                dst=a.output or Path(input('Novo arquivo .sqlite de demonstração (não existente): ').strip().strip('"'))
                print(json.dumps(prepare_demo_resume(a.prepare_demo,dst,original_isolated=isolated,operations_reconciled=reconciled),ensure_ascii=False))
            return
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
