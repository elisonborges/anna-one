"""AnnA Commerce PDV piloto localhost: sem servidor na Internet, sem acesso real."""
import argparse, hashlib, hmac, json, secrets, webbrowser, threading, time
from collections import deque
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from core import Database, RuleError, VERSION, MAX_BACKUP_BYTES
import sqlite3

ROOT=Path(__file__).resolve().parent
def make_server(db,token,port=0):
    # Only the bootstrap administrator and short-lived, local pilot cashier sessions.
    # Protect permission checks and commands against concurrent revocation on this local server.
    gate=threading.RLock();sessions={};attempts=deque();by_code={}
    cashier_get={'/api/state','/api/catalog','/api/customers','/api/credit-account','/api/quotes','/api/quote-detail'}
    cashier_post={'/api/open','/api/close','/api/cash','/api/sale','/api/customer','/api/quote','/api/credit-receipt','/api/logout'}
    class Handler(BaseHTTPRequestHandler):
        server_version='AnnA-PDV-Pilot'
        def log_message(self,fmt,*args): pass # no tokens/personal data in request logs
        def send(self,status,body,content='application/json; charset=utf-8'):
            if not isinstance(body,bytes):body=json.dumps(body,ensure_ascii=False).encode('utf8')
            self.send_response(status);self.send_header('Content-Type',content);self.send_header('Content-Length',str(len(body)))
            self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.send_header('Referrer-Policy','no-referrer')
            self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
            self.end_headers();self.wfile.write(body)
        def trusted_host(self):return self.headers.get('Host')==f'127.0.0.1:{self.server.server_port}'
        def bearer(self):
            value=self.headers.get('Authorization','')
            return value[7:] if value.startswith('Bearer ') and len(value)<=200 else ''
        def identity(self):
            if not self.trusted_host():return None
            supplied=self.bearer()
            if hmac.compare_digest(supplied.encode(),token.encode()):return {'role':'admin','actor':db.operator,'name':'Administrador do piloto'}
            session=sessions.get(supplied)
            if not session:return None
            if session['expires']<=time.monotonic():
                sessions.pop(supplied,None);return None
            row=db.operator_status(session['code'])
            if not row or not row['active'] or row['revision']!=session['revision']:
                sessions.pop(supplied,None);return None
            return {**session,'name':row['name']}
        def local_db(self,identity):
            return db if identity['role']=='admin' else Database(db.path,*db.scope,terminal=db.terminal,operator=identity['actor'])
        def read_json(self,limit=65536):
            size=int(self.headers.get('Content-Length','0'))
            if not 1<=size<=limit:raise RuleError('Requisição demasiado grande ou vazia.')
            raw=self.rfile.read(size)
            if len(raw)!=size:raise RuleError('Requisição incompleta.')
            value=json.loads(raw)
            if not isinstance(value,dict):raise RuleError('Dados inválidos.')
            return value
        def json_origin(self):
            return self.trusted_host() and self.headers.get('Origin')==f'http://127.0.0.1:{self.server.server_port}' and self.headers.get('Content-Type','').split(';')[0]=='application/json'
        def login(self):
            # Bound both global and per-account failures, without logging or exposing the PIN.
            stamp=time.monotonic()
            while attempts and stamp-attempts[0]>60:attempts.popleft()
            for k,v in list(by_code.items()):
                while v and stamp-v[0]>300:v.popleft()
                if not v:by_code.pop(k,None)
            if len(attempts)>=10:return self.send(429,{'error':'Muitas tentativas. Aguarde antes de tentar novamente.'})
            d=self.read_json(1024);code=d.get('code')
            bucket=code if isinstance(code,str) and len(code)<=24 else 'invalid'
            q=by_code.setdefault(bucket,deque())
            if len(q)>=5:return self.send(429,{'error':'Muitas tentativas. Aguarde antes de tentar novamente.'})
            try:op=db.operator_login(code,d.get('pin'))
            except RuleError:
                attempts.append(stamp);q.append(stamp)
                if len(by_code)>256:by_code.clear()
                return self.send(401,{'error':'Código ou PIN inválido.'})
            by_code.pop(bucket,None)
            # A single active credential session per operator on this pilot server.
            for k,v in list(sessions.items()):
                if v['code']==op['code'] or v['expires']<=stamp:sessions.pop(k,None)
            sid=secrets.token_urlsafe(32);sessions[sid]={**op,'expires':stamp+8*3600}
            return self.send(200,{'token':sid,'role':op['role'],'operator':op['actor'],'operatorName':op['name']})
        def do_GET(self):
            with gate:return self.get_impl()
        def get_impl(self):
            if not self.trusted_host():return self.send(403,{'error':'Origem não autorizada.'})
            u=urlparse(self.path)
            assets={'/':('index.html','text/html; charset=utf-8'),'/app.js':('app.js','text/javascript; charset=utf-8'),'/style.css':('style.css','text/css; charset=utf-8'),'/logo.svg':('logo.svg','image/svg+xml'),'/backup.mjs':('backup.mjs','text/javascript; charset=utf-8')}
            if u.path in assets:
                name,mime=assets[u.path];return self.send(200,(ROOT/'web'/name).read_bytes(),mime)
            who=self.identity()
            if not who:return self.send(401,{'error':'Acesse com operador cadastrado ou link privado do administrador.'})
            if who['role']!='admin' and u.path not in cashier_get:return self.send(403,{'error':'Seu perfil não permite esta área.'})
            active_db=self.local_db(who)
            if u.path=='/api/operators':return self.send(200,db.operators())
            if u.path=='/api/backup':
                try:return self.send(200,db.backup_snapshot(),'application/octet-stream')
                except RuleError as e:return self.send(400,{'error':str(e)})
                except (sqlite3.Error,OSError):return self.send(503,{'error':'Não foi possível preparar a cópia local.'})
            if u.path=='/api/state':
                result=active_db.state();result['role']=who['role'];result['operatorName']=who['name']
                result['occupied']=bool(result['current'] and result['current']['operator']!=who['actor'])
                if result['occupied']:result['current']=None
                if result['last'] and result['last']['operator']!=who['actor']:result['last']=None
                return self.send(200,result)
            if u.path=='/api/catalog':
                rows=active_db.catalog(parse_qs(u.query).get('q',[''])[0])
                if who['role']!='admin':rows=[{k:v for k,v in x.items() if k!='cost'} for x in rows]
                return self.send(200,rows)
            q=parse_qs(u.query)
            if u.path in ('/api/report','/api/purchases','/api/stock-snapshot','/api/stock-history','/api/sales-history','/api/sale-detail','/api/quotes','/api/quote-detail','/api/customers','/api/credit-account'):
                try:
                    a=q.get('start',[''])[0];b=q.get('end',[''])[0]
                    if u.path=='/api/customers':result=active_db.customer_search(q.get('q',[''])[0],q.get('pending',[''])[0]=='1')
                    elif u.path=='/api/credit-account':result=active_db.credit_account(q.get('id',[''])[0])
                    elif u.path=='/api/quotes':result=active_db.quote_history(a,b,q.get('code',[''])[0])
                    elif u.path=='/api/quote-detail':result=active_db.quote_detail(q.get('id',[''])[0])
                    elif u.path=='/api/sales-history':result=active_db.sales_history(a,b,q.get('code',[''])[0])
                    elif u.path=='/api/sale-detail':result=active_db.sale_detail(q.get('id',[''])[0])
                    elif u.path=='/api/stock-snapshot':result=active_db.stock_snapshot(q.get('id',[''])[0])
                    elif u.path=='/api/stock-history':result=active_db.stock_history(a,b,q.get('id',[''])[0],q.get('kind',[''])[0])
                    elif u.path=='/api/report':result=active_db.sales_report(a,b,q.get('terminal',[''])[0],q.get('operator',[''])[0])
                    else:result=active_db.purchase_history(a,b)
                    return self.send(200,result)
                except RuleError as e:return self.send(400,{'error':str(e)})
            return self.send(404,{'error':'Rota inexistente.'})
        def do_POST(self):
            with gate:return self.post_impl()
        def post_impl(self):
            if not self.trusted_host():return self.send(403,{'error':'Origem não autorizada.'})
            if self.path=='/api/login':
                if not self.json_origin():return self.send(403,{'error':'Origem ou formato inválido.'})
                try:return self.login()
                except (RuleError,ValueError,UnicodeError):return self.send(400,{'error':'Dados de acesso inválidos.'})
            who=self.identity()
            if not who:return self.send(401,{'error':'Acesso não autorizado.'})
            if who['role']!='admin' and self.path not in cashier_post:return self.send(403,{'error':'Seu perfil não permite esta operação.'})
            active_db=self.local_db(who)
            if self.path in ('/api/logout','/api/operator-create','/api/operator-update'):
                if not self.json_origin():return self.send(403,{'error':'Origem ou formato inválido.'})
                try:
                    d=self.read_json(4096)
                    if self.path=='/api/logout':
                        if who['role']!='admin':sessions.pop(self.bearer(),None)
                        return self.send(200,{'success':True})
                    if who['role']!='admin':return self.send(403,{'error':'Somente administrador do piloto.'})
                    result=db.operator_create(d) if self.path=='/api/operator-create' else db.operator_update(d)
                    if self.path=='/api/operator-update':
                        for key,v in list(sessions.items()):
                            if v['code']==result['code']:sessions.pop(key,None)
                    return self.send(200,result)
                except (RuleError,ValueError,TypeError,UnicodeError) as e:return self.send(400,{'error':str(e)[:180]})
                except sqlite3.Error:return self.send(503,{'error':'Não foi possível concluir a configuração.'})
            if self.path=='/api/backup-recovery':
                if self.headers.get('Origin')!=f'http://127.0.0.1:{self.server.server_port}' or self.headers.get('Content-Type','').split(';')[0]!='application/octet-stream':return self.send(403,{'error':'Origem ou formato inválido.'})
                try:
                    size=int(self.headers.get('Content-Length','0'))
                    if not 100<=size<=MAX_BACKUP_BYTES:return self.send(413,{'error':'Cópia fora do limite permitido.'})
                    raw=self.rfile.read(size)
                    if len(raw)!=size:return self.send(400,{'error':'Cópia incompleta.'})
                    return self.send(200,db.recovery_copy(raw))
                except (RuleError,ValueError) as e:return self.send(400,{'error':str(e)[:180]})
                except (sqlite3.Error,OSError):return self.send(503,{'error':'Não foi possível preparar uma recuperação separada.'})
            if self.headers.get('Origin')!=f'http://127.0.0.1:{self.server.server_port}' or self.headers.get('Content-Type','').split(';')[0]!='application/json':return self.send(403,{'error':'Origem ou formato inválido.'})
            commands={'/api/open':active_db.open,'/api/close':active_db.close,'/api/cash':active_db.cash,'/api/sale':active_db.sale,'/api/product':active_db.save_product,'/api/adjust':active_db.adjust,'/api/customer':active_db.save_customer,'/api/purchase':active_db.purchase,'/api/brand':active_db.save_brand,'/api/stock-count':active_db.count_stock,'/api/return':active_db.return_sale,'/api/quote':active_db.save_quote,'/api/quote-cancel':active_db.cancel_quote,'/api/credit-receipt':active_db.settle_credit}
            if self.path not in commands:return self.send(404,{'error':'Rota indisponível.'})
            try:
                size=int(self.headers.get('Content-Length','0')); 
                if not 1<=size<=65536:return self.send(413,{'error':'Requisição demasiado grande.'})
                payload=json.loads(self.rfile.read(size))
                if not isinstance(payload,dict) or not isinstance(payload.get('data'),dict):raise RuleError('Dados inválidos.')
                if set(payload)!={'id','data'}:raise RuleError('Estrutura inválida.')
                result=commands[self.path](payload['id'],payload['data']);return self.send(200,result)
            except (RuleError,ValueError,KeyError,TypeError,UnicodeError) as e:return self.send(400,{'error':str(e)[:180]})
            except sqlite3.Error:return self.send(503,{'error':'Banco local indisponível. Preserve o código da operação e tente novamente.'})
    return ThreadingHTTPServer(('127.0.0.1',port),Handler)
def main():
    p=argparse.ArgumentParser(description='AnnA Commerce PDV piloto — somente dados fictícios');p.add_argument('--data',type=Path,default=Path.home()/'.anna-gc-piloto'/'pilot.sqlite');p.add_argument('--port',type=int,default=8787);p.add_argument('--no-browser',action='store_true');a=p.parse_args()
    a.data.parent.mkdir(parents=True,exist_ok=True);db=Database(a.data);db.initialize(seed=True);token=secrets.token_urlsafe(32);server=make_server(db,token,a.port)
    url=f'http://127.0.0.1:{server.server_port}/#acesso={token}'
    print(f'AnnA Commerce PDV piloto {VERSION}. Use exclusivamente dados fictícios.\nAbra o link privado: {url}\nCtrl+C encerra o serviço; os registros ficam salvos.',flush=True)
    if not a.no_browser:webbrowser.open(url)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()
if __name__=='__main__':main()
