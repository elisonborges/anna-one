#!/usr/bin/env python3
"""Encrypted Service Desk logical backup; recovery keys are independent and never uploaded."""
import argparse,base64,getpass,hashlib,json,os,secrets,subprocess,sys
from pathlib import Path
from urllib.parse import urlparse,unquote,parse_qs
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
MAGIC=b'ANNA-SD-BACKUP-v1\n'
MAX=600*1024*1024
def b64(b):return base64.urlsafe_b64encode(b).decode('ascii')
def raw(s):return base64.urlsafe_b64decode(s.encode('ascii'))
def key(path):
 v=raw(Path(path).read_text().strip())
 if len(v)!=32:raise ValueError('Chave de recuperação inválida.')
 return v
def write_new(path,data):
 fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
def pack(data,keys,source):
 if not data or len(data)>MAX or len(keys)!=2 or keys[0]==keys[1]:raise ValueError('Cópia vazia, maior que 600 MiB ou chaves não independentes.')
 dk=secrets.token_bytes(32);nonce=secrets.token_bytes(12)
 meta={'version':1,'source':source,'schema':'anna_sd','dump_sha256':hashlib.sha256(data).hexdigest(),'nonce':b64(nonce),'envelopes':[]}
 for k in keys:
  n=secrets.token_bytes(12);meta['envelopes'].append({'nonce':b64(n),'wrapped':b64(AESGCM(k).encrypt(n,dk,MAGIC))})
 header=json.dumps(meta,separators=(',',':'),sort_keys=True).encode()
 return MAGIC+len(header).to_bytes(4,'big')+header+AESGCM(dk).encrypt(nonce,data,MAGIC+header)
def unpack(blob,k):
 if len(blob)>MAX+65536 or not blob.startswith(MAGIC):raise ValueError('Arquivo inválido.')
 start=len(MAGIC);n=int.from_bytes(blob[start:start+4],'big')
 if not 0<n<65536:raise ValueError('Cabeçalho inválido.')
 h=blob[start+4:start+4+n];m=json.loads(h);dk=None
 if m.get('version')!=1 or m.get('schema')!='anna_sd' or len(m.get('envelopes',[]))!=2:raise ValueError('Arquivo incompatível.')
 for env in m['envelopes']:
  try:dk=AESGCM(k).decrypt(raw(env['nonce']),raw(env['wrapped']),MAGIC);break
  except Exception:pass
 if dk is None:raise ValueError('Chave incorreta ou arquivo alterado.')
 data=AESGCM(dk).decrypt(raw(m['nonce']),blob[start+4+n:],MAGIC+h)
 if hashlib.sha256(data).hexdigest()!=m['dump_sha256']:raise ValueError('Integridade inválida.')
 return m,data
def connection(dsn):
 u=urlparse(dsn);opts=parse_qs(u.query);name=unquote(u.path.lstrip('/'))
 if u.scheme not in ('postgres','postgresql') or not u.hostname or not name or not u.username or u.fragment:raise ValueError('Conexão PostgreSQL inválida.')
 if set(opts)-{'sslmode','channel_binding'}:raise ValueError('Use URL direta com sslmode/channel_binding apenas.')
 ssl=opts.get('sslmode',['require'])[0]
 if u.hostname not in ('localhost','127.0.0.1','::1') and ssl not in ('require','verify-ca','verify-full'):raise ValueError('TLS obrigatório para conexão remota.')
 if '-pooler' in u.hostname:raise ValueError('Use endpoint direto, não pooler.')
 e=os.environ.copy()
 for k in list(e):
  if k.startswith('PG') or k in ('SD_BACKUP_DSN','SD_RESTORE_DSN'):e.pop(k,None)
 e.update(PGHOST=u.hostname,PGPORT=str(u.port or 5432),PGDATABASE=name,PGUSER=unquote(u.username),PGPASSWORD=unquote(u.password or ''),PGSSLMODE=ssl,PGCONNECT_TIMEOUT='12')
 if 'channel_binding' in opts:e['PGCHANNELBINDING']=opts['channel_binding'][0]
 return {'host':u.hostname,'port':u.port or 5432,'database':name},e
def tool(name,args,env,data=None):
 executable=os.environ.get('ANNA_SD_'+name.upper(),name)
 r=subprocess.run([executable,*args],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,check=False)
 if r.returncode!=0:raise RuntimeError(f'{name} falhou (código {r.returncode}); confira versões, conexão e permissões sem expor credenciais.')
 return r.stdout
def source_dsn(var,prompt):return os.environ.get(var) or getpass.getpass(prompt)
def main():
 a=argparse.ArgumentParser(description=__doc__);sub=a.add_subparsers(dest='cmd',required=True)
 s=sub.add_parser('keygen');s.add_argument('out')
 s=sub.add_parser('backup');s.add_argument('--master-key',required=True);s.add_argument('--admin-key',required=True);s.add_argument('--out',required=True)
 s=sub.add_parser('verify');s.add_argument('archive');s.add_argument('--key',required=True)
 s=sub.add_parser('restore');s.add_argument('archive');s.add_argument('--key',required=True);s.add_argument('--confirm',required=True)
 x=a.parse_args()
 if x.cmd=='keygen':write_new(x.out,(b64(secrets.token_bytes(32))+'\n').encode());print('Chave criada. Guarde-a separadamente do arquivo de backup.');return
 if x.cmd=='backup':
  source,e=connection(source_dsn('SD_BACKUP_DSN','URL direta de origem (oculta): '))
  data=tool('pg_dump',['--format=custom','--schema=anna_sd','--no-owner','--no-privileges','--no-password'],e)
  blob=pack(data,[key(x.master_key),key(x.admin_key)],source);write_new(x.out,blob);print('Backup criptografado criado sem alterar a origem.');return
 meta,data=unpack(Path(x.archive).read_bytes(),key(x.key))
 if x.cmd=='verify':print('Integridade e chave confirmadas. Nenhum banco alterado.');return
 target,e=connection(source_dsn('SD_RESTORE_DSN','URL direta do destino isolado (oculta): '))
 if target==meta['source'] or target['database']==meta['source']['database'] or x.confirm!='RESTAURAR '+target['database']:raise ValueError('Use banco descartável de nome diferente; confirmação deve ser RESTAURAR <nome>.')
 exists=tool('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',"SELECT CASE WHEN to_regnamespace('anna_sd') IS NULL THEN 'empty' ELSE 'occupied' END"],e).decode().strip()
 if exists!='empty':raise ValueError('O schema anna_sd já existe; restauração recusada.')
 tool('pg_restore',['--single-transaction','--exit-on-error','--no-owner','--no-privileges','--dbname='+target['database']],e,data)
 print('Restauração concluída em destino isolado. Permissões de runtime exigem reaplicação auditada.')
if __name__=='__main__':
 try:main()
 except Exception as e:print('Operação interrompida: '+(str(e) if isinstance(e,(ValueError,RuntimeError,FileExistsError)) else type(e).__name__),file=sys.stderr);sys.exit(1)
