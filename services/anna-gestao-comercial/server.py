"""AnnA Commerce PDV piloto localhost: sem servidor na Internet, sem acesso real."""
import argparse, hashlib, hmac, json, secrets, webbrowser
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from core import Database, RuleError, VERSION, MAX_BACKUP_BYTES
import sqlite3

ROOT=Path(__file__).resolve().parent
def make_server(db,token,port=0):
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
        def authorized(self):
            return self.trusted_host() and hmac.compare_digest(self.headers.get('Authorization','').encode(),('Bearer '+token).encode())
        def do_GET(self):
            if not self.trusted_host():return self.send(403,{'error':'Origem não autorizada.'})
            u=urlparse(self.path)
            assets={'/':('index.html','text/html; charset=utf-8'),'/app.js':('app.js','text/javascript; charset=utf-8'),'/style.css':('style.css','text/css; charset=utf-8'),'/logo.svg':('logo.svg','image/svg+xml'),'/backup.mjs':('backup.mjs','text/javascript; charset=utf-8')}
            if u.path in assets:
                name,mime=assets[u.path];return self.send(200,(ROOT/'web'/name).read_bytes(),mime)
            if not self.authorized():return self.send(401,{'error':'Abra pelo link privado do piloto.'})
            if u.path=='/api/backup':
                try:return self.send(200,db.backup_snapshot(),'application/octet-stream')
                except RuleError as e:return self.send(400,{'error':str(e)})
                except (sqlite3.Error,OSError):return self.send(503,{'error':'Não foi possível preparar a cópia local.'})
            if u.path=='/api/state':return self.send(200,db.state())
            if u.path=='/api/catalog':return self.send(200,db.catalog(parse_qs(u.query).get('q',[''])[0]))
            q=parse_qs(u.query)
            if u.path in ('/api/report','/api/purchases','/api/stock-snapshot','/api/stock-history','/api/sales-history','/api/sale-detail','/api/quotes','/api/quote-detail','/api/customers','/api/credit-account'):
                try:
                    a=q.get('start',[''])[0];b=q.get('end',[''])[0]
                    if u.path=='/api/customers':result=db.customer_search(q.get('q',[''])[0],q.get('pending',[''])[0]=='1')
                    elif u.path=='/api/credit-account':result=db.credit_account(q.get('id',[''])[0])
                    elif u.path=='/api/quotes':result=db.quote_history(a,b,q.get('code',[''])[0])
                    elif u.path=='/api/quote-detail':result=db.quote_detail(q.get('id',[''])[0])
                    elif u.path=='/api/sales-history':result=db.sales_history(a,b,q.get('code',[''])[0])
                    elif u.path=='/api/sale-detail':result=db.sale_detail(q.get('id',[''])[0])
                    elif u.path=='/api/stock-snapshot':result=db.stock_snapshot(q.get('id',[''])[0])
                    elif u.path=='/api/stock-history':result=db.stock_history(a,b,q.get('id',[''])[0],q.get('kind',[''])[0])
                    elif u.path=='/api/report':result=db.sales_report(a,b,q.get('terminal',[''])[0],q.get('operator',[''])[0])
                    else:result=db.purchase_history(a,b)
                    return self.send(200,result)
                except RuleError as e:return self.send(400,{'error':str(e)})
            return self.send(404,{'error':'Rota inexistente.'})
        def do_POST(self):
            if not self.authorized():return self.send(401,{'error':'Acesso não autorizado.'})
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
            commands={'/api/open':db.open,'/api/close':db.close,'/api/cash':db.cash,'/api/sale':db.sale,'/api/product':db.save_product,'/api/adjust':db.adjust,'/api/customer':db.save_customer,'/api/purchase':db.purchase,'/api/brand':db.save_brand,'/api/stock-count':db.count_stock,'/api/return':db.return_sale,'/api/quote':db.save_quote,'/api/quote-cancel':db.cancel_quote,'/api/credit-receipt':db.settle_credit}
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
