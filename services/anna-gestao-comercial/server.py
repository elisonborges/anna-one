"""AnnA Commerce PDV piloto localhost: sem servidor na Internet, sem acesso real."""
import argparse, hashlib, hmac, json, secrets, webbrowser, threading, time, ipaddress, ssl, re
from collections import deque
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from core import Database, RuleError, VERSION, MAX_BACKUP_BYTES
import sqlite3
from entitlement import (GrantGuard, activate_grant, stored_grant, database_instance, prepare_managed, prohibit_managed_demo, read_public, require_managed, verify_grant, MAX_GRANT)

ROOT=Path(__file__).resolve().parent
PRIVATE_LANS=tuple(ipaddress.ip_network(x) for x in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16'))
def validate_lan(bind,network):
    address=ipaddress.IPv4Address(bind);net=ipaddress.IPv4Network(network)
    if not any(net.subnet_of(x) for x in PRIVATE_LANS) or address not in net or address in (net.network_address,net.broadcast_address) or not 16<=net.prefixlen<=30:
        raise ValueError('Informe IP e sub-rede local privada RFC1918 (prefixo /16 a /30); não use endereço público ou curinga.')
    return net
class PrivateBalanceAccess:
    """Synthetic, loopback demonstration only; hash-only in RAM, no synchronization."""
    def __init__(self,db,clock=time.monotonic,wall=time.time):
        self.db=db;self.clock=clock;self.wall=wall;self.records={};self.attempts=deque()
    def prune(self):
        stamp=self.clock()
        for digest,r in list(self.records.items()):
            if r['until']<=stamp:self.records.pop(digest,None)
        while self.attempts and stamp-self.attempts[0]>=60:self.attempts.popleft()
    def revoke(self,customer):
        for digest,r in list(self.records.items()):
            if r['customer']==customer:self.records.pop(digest,None)
    def issue(self,customer,minutes,confirmed):
        if confirmed is not True or type(minutes) is not int or minutes not in (15,60):raise RuleError('Confirme a entrega exclusiva ao titular e escolha 15 ou 60 minutos.')
        account=self.db.credit_account(customer)
        if account['truncatedOpen']:raise RuleError('Conta incompleta; faça a conferência administrativa.')
        self.prune();self.revoke(customer)
        if len(self.records)>=100:raise RuleError('Limite de acessos temporários atingido.')
        secret=secrets.token_urlsafe(32);digest=hashlib.sha256(secret.encode()).digest()
        self.records[digest]={'customer':customer,'until':self.clock()+minutes*60}
        return {'code':secret,'expiresAt':int(self.wall())+minutes*60}
    def inspect(self,secret):
        self.prune()
        if len(self.attempts)>=60:return None,429
        self.attempts.append(self.clock())
        if not isinstance(secret,str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}',secret):return None,401
        r=self.records.get(hashlib.sha256(secret.encode()).digest())
        if r is None:return None,401
        account=self.db.credit_account(r['customer'])
        if account['truncatedOpen']:return None,409
        rows=[{'origin':x['origin'],'date':x.get('cutoff') or x['at'][:10],'due':x.get('due_on'),'balance':x['balance']} for x in account['outstanding']]
        if sum(x['balance'] for x in rows)!=account['balance']:return None,409
        return {'store':self.db.state()['store'],'customer':account['customer']['name'],'balance':account['balance'],'items':rows,'checkedAt':int(self.wall()),'expiresIn':max(0,int(r['until']-self.clock()))},200

def make_server(db,token,port=0,bind='127.0.0.1',lan_network=None,tls_context=None,grant_guard=None,trust_anchor=None):
    lan_mode=lan_network is not None
    if bind!='127.0.0.1':
        if not lan_mode or not tls_context:raise ValueError('A rede local exige sub-rede privada e TLS.')
        lan_network=validate_lan(bind,str(lan_network))
    if lan_mode and not tls_context:raise ValueError('Modo LAN exige TLS.')
    if lan_mode and ipaddress.ip_address(bind) not in lan_network:raise ValueError('IP fora da sub-rede autorizada.')
    scheme='https' if tls_context else 'http'
    def peer_allowed(peer):
        return ipaddress.ip_address(peer) in lan_network if lan_mode else peer=='127.0.0.1'

    # Only the bootstrap administrator and short-lived, local pilot cashier sessions.
    # Protect permission checks and commands against concurrent revocation on this local server.
    gate=threading.RLock();sessions={};attempts=deque();by_code={};private_access=PrivateBalanceAccess(db)
    cashier_get={'/api/shift-history','/api/shift-detail','/api/receipt','/api/state','/api/catalog','/api/contingency-catalog','/api/draft-status','/api/lot-projection','/api/weight-label','/api/customers','/api/credit-account','/api/quotes','/api/quote-detail'}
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
        def trusted_host(self):return peer_allowed(self.client_address[0]) and self.headers.get('Host')==f'{bind}:{self.server.server_port}'
        def bearer(self):
            value=self.headers.get('Authorization','')
            return value[7:] if value.startswith('Bearer ') and len(value)<=200 else ''
        def identity(self):
            if not self.trusted_host():return None
            supplied=self.bearer()
            if hmac.compare_digest(supplied.encode(),token.encode()):
                if lan_mode and self.client_address[0]!=bind:return None
                return {'role':'admin','actor':db.operator,'name':'Administrador do piloto','terminal':db.terminal}
            session=sessions.get(supplied)
            if not session:return None
            if session['expires']<=time.monotonic():
                sessions.pop(supplied,None);return None
            row=db.operator_status(session['code'])
            if not row or not row['active'] or row['revision']!=session['revision']:
                sessions.pop(supplied,None);return None
            if session.get('terminalCode'):
                term=db.terminal_status(session['terminalCode'])
                if not term or not term['active'] or term['revision']!=session['terminalRevision']:
                    sessions.pop(supplied,None);return None
            return {**session,'name':row['name']}
        def local_db(self,identity):
            return db if identity['role']=='admin' else Database(db.path,*db.scope,terminal=identity['terminal'],operator=identity['actor'])
        def read_json(self,limit=65536):
            size=int(self.headers.get('Content-Length','0'))
            if not 1<=size<=limit:raise RuleError('Requisição demasiado grande ou vazia.')
            raw=self.rfile.read(size)
            if len(raw)!=size:raise RuleError('Requisição incompleta.')
            value=json.loads(raw)
            if not isinstance(value,dict):raise RuleError('Dados inválidos.')
            return value
        def json_origin(self):
            return self.trusted_host() and self.headers.get('Origin')==f'{scheme}://{bind}:{self.server.server_port}' and self.headers.get('Content-Type','').split(';')[0]=='application/json'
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
            try:
                op=db.operator_login(code,d.get('pin'))
                term=d.get('terminal','');secret=d.get('pairingKey','')
                if lan_mode or term or secret:
                    paired=db.terminal_pair(term,secret)
                    op.update(terminal=paired['code'],terminalCode=paired['code'],terminalRevision=paired['revision'])
                else:op.update(terminal=db.terminal)
            except RuleError:
                attempts.append(stamp);q.append(stamp)
                if len(by_code)>256:by_code.clear()
                return self.send(401,{'error':'Código, PIN ou pareamento inválido.'})
            by_code.pop(bucket,None)
            if db.operator_open_elsewhere(op['actor'],op['terminal']):return self.send(409,{'error':'Operador com turno aberto em outro PDV. Encerre antes de trocar.'})
            # A single active credential session per operator on this pilot server.
            for k,v in list(sessions.items()):
                if v['code']==op['code'] or v['expires']<=stamp:sessions.pop(k,None)
            sid=secrets.token_urlsafe(32);sessions[sid]={**op,'expires':stamp+8*3600}
            return self.send(200,{'token':sid,'role':op['role'],'operator':op['actor'],'operatorName':op['name'],'terminal':op['terminal']})
        def do_GET(self):
            with gate:return self.get_impl()
        def get_impl(self):
            if not self.trusted_host():return self.send(403,{'error':'Origem não autorizada.'})
            u=urlparse(self.path)
            assets={'/':('index.html','text/html; charset=utf-8'),'/app.js':('app.js','text/javascript; charset=utf-8'),'/style.css':('style.css','text/css; charset=utf-8'),'/logo.svg':('logo.svg','image/svg+xml'),'/backup.mjs':('backup.mjs','text/javascript; charset=utf-8'),'/weighted-label.mjs':('weighted-label.mjs','text/javascript; charset=utf-8'),'/continuity.mjs':('continuity.mjs','text/javascript; charset=utf-8'),'/private-statement.mjs':('private-statement.mjs','text/javascript; charset=utf-8'),'/consulta-particular.html':('consulta-particular.html','text/html; charset=utf-8'),'/private-balance.mjs':('private-balance.mjs','text/javascript; charset=utf-8'),'/lab-pagamentos.html':('lab-pagamentos.html','text/html; charset=utf-8'),'/payment-lab.mjs':('payment-lab.mjs','text/javascript; charset=utf-8'),'/payment-simulator.mjs':('payment-simulator.mjs','text/javascript; charset=utf-8'),'/commercial-draft.mjs':('commercial-draft.mjs','text/javascript; charset=utf-8'),'/pdv-offline-sw.js':('pdv-offline-sw.js','text/javascript; charset=utf-8')}
            if u.path in ('/consulta-particular.html','/private-balance.mjs') and (lan_mode or grant_guard):return self.send(404,{'error':'Consulta particular indisponível.'})
            if u.path in assets:
                name,mime=assets[u.path];return self.send(200,(ROOT/'web'/name).read_bytes(),mime)
            if u.path=='/api/login-config':return self.send(200,{'lanMode':lan_mode,'pairingRequired':lan_mode,'managedPilot':grant_guard is not None})
            who=self.identity()
            if not who:return self.send(401,{'error':'Acesse com operador cadastrado ou link privado do administrador.'})
            if who['role']!='admin' and u.path not in cashier_get:return self.send(403,{'error':'Seu perfil não permite esta área.'})
            active_db=self.local_db(who)
            if u.path=='/api/auto-materials':
                if who['role']!='admin':return self.send(403,{'error':'Somente administrador.'})
                try:
                    d=active_db.auto_material_state();d['eligible']=d['eligible'] and grant_guard is None;return self.send(200,d)
                except (RuleError,sqlite3.Error):return self.send(503,{'error':'Consulta de oficina indisponível.'})
            if u.path=='/api/operators':return self.send(200,db.operators())
            if u.path=='/api/terminals':return self.send(200,db.terminals())
            if u.path=='/api/backup':
                try:return self.send(200,db.backup_snapshot(),'application/octet-stream')
                except RuleError as e:return self.send(400,{'error':str(e)})
                except (sqlite3.Error,OSError):return self.send(503,{'error':'Não foi possível preparar a cópia local.'})
            if u.path=='/api/state':
                result=active_db.state();result['role']=who['role'];result['operatorName']=who['name'];result['lanMode']=lan_mode;result['entitlement']=grant_guard.status() if grant_guard else {'mode':'demonstration','active':True,'readOnly':False}
                if grant_guard and who['role']=='admin':result['installation']={'organization':active_db.scope[0],'store':active_db.scope[1],'instance':result['instance'],'mode':'exclusive-pilot'}
                result['occupied']=bool(result['current'] and result['current']['operator']!=who['actor'])
                if result['occupied']:result['current']=None
                if result['last'] and result['last']['operator']!=who['actor']:result['last']=None
                return self.send(200,result)
            if u.path=='/api/store-segment':return self.send(200,active_db.store_segment())
            if u.path=='/api/fiscal-overview':
                try:
                    q=parse_qs(u.query);return self.send(200,active_db.fiscal_overview(q.get('q',[''])[0],q.get('status',['all'])[0]))
                except RuleError as e:return self.send(400,{'error':str(e)})
            if u.path=='/api/fiscal-profile':
                try:return self.send(200,active_db.fiscal_profile(parse_qs(u.query).get('id',[''])[0]))
                except RuleError as e:return self.send(400,{'error':str(e)})
            if u.path=='/api/weight-label':return self.send(200,active_db.weight_label_profile())
            if u.path=='/api/contingency-catalog':
                try:return self.send(200,active_db.contingency_catalog())
                except RuleError as e:return self.send(400,{'error':str(e)})
            if u.path=='/api/draft-status':
                try:return self.send(200,active_db.contingency_draft_status(parse_qs(u.query).get('id',[''])[0]))
                except RuleError as e:return self.send(400,{'error':str(e)})
            if u.path=='/api/lot-projection':
                try:return self.send(200,active_db.lot_projection(parse_qs(u.query).get('id',[''])[0]))
                except RuleError as e:return self.send(400,{'error':str(e)})
            if u.path=='/api/catalog':
                rows=active_db.catalog(parse_qs(u.query).get('q',[''])[0])
                if who['role']!='admin':rows=[{k:v for k,v in x.items() if k!='cost'} for x in rows]
                return self.send(200,rows)
            q=parse_qs(u.query)
            if u.path in ('/api/shift-history','/api/shift-detail'):
                try:
                    result=active_db.shift_history(q.get('start',[''])[0],q.get('end',[''])[0],admin=who['role']=='admin',terminal=q.get('terminal',[''])[0],operator=q.get('operator',[''])[0]) if u.path=='/api/shift-history' else active_db.shift_detail(q.get('id',[''])[0],admin=who['role']=='admin')
                    return self.send(200,result)
                except RuleError as e:return self.send(400,{'error':str(e)})
            if u.path=='/api/receipt':
                try:return self.send(200,active_db.receipt(q.get('code',[''])[0],admin=who['role']=='admin'))
                except RuleError as e:return self.send(400,{'error':str(e)})
            if u.path in ('/api/report','/api/purchases','/api/stock-snapshot','/api/stock-history','/api/lot-count-history','/api/purchase-lots','/api/sales-history','/api/sale-detail','/api/quotes','/api/quote-detail','/api/customers','/api/credit-account'):
                try:
                    a=q.get('start',[''])[0];b=q.get('end',[''])[0]
                    if u.path=='/api/customers':result=active_db.customer_search(q.get('q',[''])[0],q.get('pending',[''])[0]=='1')
                    elif u.path=='/api/credit-account':
                        result=active_db.credit_account(q.get('id',[''])[0])
                        if who['role']!='admin':
                            result['openingAdjustments']=[]
                            for row in (result['outstanding']+result['settled']+[result['opening']]):
                                if row:row.pop('reference',None)
                    elif u.path=='/api/quotes':result=active_db.quote_history(a,b,q.get('code',[''])[0])
                    elif u.path=='/api/quote-detail':result=active_db.quote_detail(q.get('id',[''])[0])
                    elif u.path=='/api/sales-history':result=active_db.sales_history(a,b,q.get('code',[''])[0])
                    elif u.path=='/api/sale-detail':result=active_db.sale_detail(q.get('id',[''])[0])
                    elif u.path=='/api/stock-snapshot':result=active_db.stock_snapshot(q.get('id',[''])[0])
                    elif u.path=='/api/lot-count-history':result=active_db.lot_count_history(q.get('id',[''])[0])
                    elif u.path=='/api/purchase-lots':result=active_db.purchase_lot_history(q.get('q',[''])[0],q.get('status',['all'])[0])
                    elif u.path=='/api/stock-history':result=active_db.stock_history(a,b,q.get('id',[''])[0],q.get('kind',[''])[0])
                    elif u.path=='/api/report':result=active_db.sales_report(a,b,q.get('terminal',[''])[0],q.get('operator',[''])[0])
                    else:result=active_db.purchase_history(a,b)
                    return self.send(200,result)
                except RuleError as e:return self.send(400,{'error':str(e)})
            return self.send(404,{'error':'Rota inexistente.'})
        def do_POST(self):
            with gate:return self.post_impl()
        def post_impl(self):
            nonlocal grant_guard
            if not self.trusted_host():return self.send(403,{'error':'Origem não autorizada.'})
            if self.path=='/api/private-balance':
                if lan_mode or grant_guard:return self.send(404,{'error':'Consulta particular indisponível.'})
                if not self.json_origin():return self.send(403,{'error':'Origem ou formato inválido.'})
                try:
                    d=self.read_json(1024)
                    if set(d)!={'code'}:return self.send(400,{'error':'Informe somente o código.'})
                    result,status=private_access.inspect(d['code'])
                    return self.send(status,result or {'error':'Consulta indisponível. Solicite novo acesso ao responsável.'})
                except (RuleError,ValueError,TypeError,UnicodeError,sqlite3.Error):return self.send(400,{'error':'Consulta indisponível. Solicite novo acesso ao responsável.'})
            if self.path=='/api/login':
                if not self.json_origin():return self.send(403,{'error':'Origem ou formato inválido.'})
                try:return self.login()
                except (RuleError,ValueError,UnicodeError):return self.send(400,{'error':'Dados de acesso inválidos.'})
            who=self.identity()
            if not who:return self.send(401,{'error':'Acesso não autorizado.'})
            if who['role']!='admin' and self.path not in cashier_post:return self.send(403,{'error':'Seu perfil não permite esta operação.'})
            if self.path in ('/api/food-preview-destination','/api/food-batch-preview'):
                if who['role']!='admin' or lan_mode or grant_guard:return self.send(403,{'error':'Disponível somente na demonstração local.'})
                if not self.json_origin():return self.send(403,{'error':'Origem ou formato inválido.'})
                try:
                    d=self.read_json(262144)
                    if self.path=='/api/food-preview-destination':
                        if d!={}:raise RuleError('Dados inválidos.')
                        return self.send(200,db.food_preview_destination())
                    if set(d)!={'envelope'}:raise RuleError('Dados inválidos.')
                    return self.send(200,db.food_batch_preview(d['envelope']))
                except (RuleError,ValueError,TypeError,UnicodeError):return self.send(400,{'error':'Prévia inválida, duplicada, divergente ou destinada a outro PDV.'})
            if self.path in ('/api/auto-material-preview','/api/auto-financial-preview'):
                if who['role']!='admin' or grant_guard:return self.send(403,{'error':'Disponível somente no piloto local fictício.'})
                if not self.json_origin():return self.send(403,{'error':'Origem ou formato inválido.'})
                try:
                    active=self.local_db(who);return self.send(200,(active.auto_material_preview if self.path=='/api/auto-material-preview' else active.auto_financial_preview)(self.read_json(32768)))
                except (RuleError,ValueError,TypeError,KeyError,UnicodeError) as e:return self.send(400,{'error':str(e)[:180]})
                except sqlite3.Error:return self.send(503,{'error':'Consulta de oficina indisponível.'})
            if self.path=='/api/commercial-draft-preview':
                if who['role']!='admin' or lan_mode or grant_guard:return self.send(403,{'error':'Disponível somente na demonstração local.'})
                if not self.json_origin():return self.send(403,{'error':'Origem ou formato inválido.'})
                try:
                    data=self.read_json(32768)
                    if set(data)!={'draft'}:raise RuleError('Dados inválidos.')
                    return self.send(200,db.commercial_draft_preview(data['draft']))
                except (RuleError,ValueError,TypeError,UnicodeError):return self.send(400,{'error':'Rascunho incompatível ou fora do escopo de demonstração.'})
            if self.path in ('/api/private-access-issue','/api/private-access-revoke'):
                if who['role']!='admin' or lan_mode or grant_guard:return self.send(403,{'error':'Disponível somente para administrador da demonstração local.'})
                if not self.json_origin():return self.send(403,{'error':'Origem ou formato inválido.'})
                try:
                    d=self.read_json(1024)
                    if self.path=='/api/private-access-issue':
                        if set(d)!={'customer','minutes','confirmed'}:raise RuleError('Dados inválidos.')
                        return self.send(200,private_access.issue(d['customer'],d['minutes'],d['confirmed']))
                    if set(d)!={'customer'}:raise RuleError('Dados inválidos.')
                    db.credit_account(d['customer']);private_access.revoke(d['customer']);return self.send(200,{'revoked':True})
                except (RuleError,ValueError,TypeError,UnicodeError,sqlite3.Error):return self.send(400,{'error':'Não foi possível configurar a consulta. Confira o cliente e a autorização.'})
            if self.path in ('/api/entitlement-renew','/api/entitlement-suspend'):
                if who['role']!='admin':return self.send(403,{'error':'Somente administrador do piloto.'})
                if not grant_guard or trust_anchor is None:return self.send(403,{'error':'Autorização gerenciada não configurada.'})
                if not self.json_origin():return self.send(403,{'error':'Origem ou formato inválido.'})
                try:
                    d=self.read_json(8192)
                    if self.path=='/api/entitlement-suspend':
                        if d!={'confirm':True}:raise RuleError('Confirme a suspensão.')
                        return self.send(200,grant_guard.suspend())
                    if set(d)!={'grant'} or not isinstance(d['grant'],str):raise RuleError('Arquivo de autorização inválido.')
                    candidate=activate_grant(db,d['grant'].strip(),trust_anchor,clock=grant_guard.clock,require_active=True)
                    grant_guard=candidate
                    return self.send(200,grant_guard.status())
                except (RuleError,ValueError,TypeError,UnicodeError) as e:return self.send(400,{'error':str(e)[:180]})
                except sqlite3.Error:return self.send(503,{'error':'Não foi possível atualizar a autorização local.'})
            if grant_guard and self.path in ('/api/operator-create','/api/operator-update','/api/terminal-create','/api/terminal-update'):
                try:active=grant_guard.status(write=True)['active']
                except (sqlite3.Error,ValueError):return self.send(503,{'error':'Não foi possível conferir a concessão local. Nenhuma operação efetivada.'})
                if not active:return self.send(403,{'error':'Concessão expirada, suspensa ou relógio incompatível. Somente consulta, backup e fechamento estão disponíveis.'})
            active_db=self.local_db(who)
            if self.path in ('/api/logout','/api/operator-create','/api/operator-update','/api/terminal-create','/api/terminal-update'):
                if not self.json_origin():return self.send(403,{'error':'Origem ou formato inválido.'})
                try:
                    d=self.read_json(4096)
                    if self.path=='/api/logout':
                        if who['role']!='admin':sessions.pop(self.bearer(),None)
                        else:private_access.records.clear()
                        return self.send(200,{'success':True})
                    if who['role']!='admin':return self.send(403,{'error':'Somente administrador do piloto.'})
                    result={'/api/operator-create':db.operator_create,'/api/operator-update':db.operator_update,'/api/terminal-create':db.terminal_create,'/api/terminal-update':db.terminal_update}[self.path](d)
                    if self.path=='/api/terminal-update':
                        for key,v in list(sessions.items()):
                            if v.get('terminalCode')==result['code']:sessions.pop(key,None)
                    if self.path=='/api/operator-update':
                        for key,v in list(sessions.items()):
                            if v['code']==result['code']:sessions.pop(key,None)
                    return self.send(200,result)
                except (RuleError,ValueError,TypeError,UnicodeError) as e:return self.send(400,{'error':str(e)[:180]})
                except sqlite3.Error:return self.send(503,{'error':'Não foi possível concluir a configuração.'})
            if self.path=='/api/backup-recovery':
                if self.headers.get('Origin')!=f'{scheme}://{bind}:{self.server.server_port}' or self.headers.get('Content-Type','').split(';')[0]!='application/octet-stream':return self.send(403,{'error':'Origem ou formato inválido.'})
                try:
                    size=int(self.headers.get('Content-Length','0'))
                    if not 100<=size<=MAX_BACKUP_BYTES:return self.send(413,{'error':'Cópia fora do limite permitido.'})
                    raw=self.rfile.read(size)
                    if len(raw)!=size:return self.send(400,{'error':'Cópia incompleta.'})
                    return self.send(200,db.recovery_copy(raw))
                except (RuleError,ValueError) as e:return self.send(400,{'error':str(e)[:180]})
                except (sqlite3.Error,OSError):return self.send(503,{'error':'Não foi possível preparar uma recuperação separada.'})
            if self.headers.get('Origin')!=f'{scheme}://{bind}:{self.server.server_port}' or self.headers.get('Content-Type','').split(';')[0]!='application/json':return self.send(403,{'error':'Origem ou formato inválido.'})
            if self.path in ('/api/auto-material-enable','/api/auto-material-reserve','/api/auto-material-close','/api/auto-financial-settle','/api/auto-financial-reverse') and (who['role']!='admin' or grant_guard):return self.send(403,{'error':'Disponível somente para administrador do piloto local fictício.'})
            commands={'/api/auto-financial-settle':active_db.auto_financial_settle,'/api/auto-financial-reverse':active_db.auto_financial_reverse,'/api/auto-material-enable':active_db.auto_material_enable,'/api/auto-material-reserve':active_db.auto_material_reserve,'/api/auto-material-close':active_db.auto_material_close,'/api/open':active_db.open,'/api/close':active_db.close,'/api/cash':active_db.cash,'/api/sale':active_db.sale,'/api/product':active_db.save_product,'/api/fiscal-profile':active_db.save_fiscal_profile,'/api/adjust':active_db.adjust,'/api/customer':active_db.save_customer,'/api/purchase':active_db.purchase,'/api/brand':active_db.save_brand,'/api/store-segment':active_db.save_store_segment,'/api/weight-label':active_db.save_weight_label,'/api/stock-count':active_db.count_stock,'/api/lot-count':active_db.count_lots,'/api/return':active_db.return_sale,'/api/quote':active_db.save_quote,'/api/quote-cancel':active_db.cancel_quote,'/api/opening-credit':active_db.save_opening_credit,'/api/opening-credit-adjust':active_db.adjust_opening_credit,'/api/opening-credit-reverse':active_db.reverse_opening_receipt,'/api/credit-receipt':active_db.settle_credit}
            if self.path not in commands:return self.send(404,{'error':'Rota indisponível.'})
            try:
                size=int(self.headers.get('Content-Length','0')); 
                if not 1<=size<=65536:return self.send(413,{'error':'Requisição demasiado grande.'})
                payload=json.loads(self.rfile.read(size))
                if not isinstance(payload,dict) or not isinstance(payload.get('data'),dict):raise RuleError('Dados inválidos.')
                if set(payload)!={'id','data'}:raise RuleError('Estrutura inválida.')
                if grant_guard and self.path!='/api/close' and not grant_guard.status(write=True)['active']:
                    kind={'/api/adjust':'adjustment','/api/stock-count':'stock_count','/api/credit-receipt':'credit_receipt','/api/quote-cancel':'quote_cancel'}.get(self.path,self.path.removeprefix('/api/'))
                    prior=active_db.replay_confirmed(kind,payload['id'],payload['data'])
                    if prior is not None:return self.send(200,prior)
                    return self.send(403,{'error':'Concessão expirada, suspensa ou relógio incompatível. Nenhum novo lançamento. Consulte, faça backup ou encerre o caixa.'})
                result=commands[self.path](payload['id'],payload['data']);return self.send(200,result)
            except (RuleError,ValueError,KeyError,TypeError,UnicodeError) as e:return self.send(400,{'error':str(e)[:180]})
            except sqlite3.Error:return self.send(503,{'error':'Banco local indisponível. Preserve o código da operação e tente novamente.'})
    class LocalServer(ThreadingHTTPServer):
        def get_request(self):
            sock,addr=super().get_request()
            if not peer_allowed(addr[0]):
                sock.close();raise OSError('Origem não autorizada')
            if tls_context:
                try:
                    sock.settimeout(15)
                    sock=tls_context.wrap_socket(sock,server_side=True,do_handshake_on_connect=False)
                except Exception:
                    sock.close();raise
            return sock,addr
    return LocalServer((bind,port),Handler)
def main():
    p=argparse.ArgumentParser(description='AnnA Commerce PDV piloto — somente dados fictícios');p.add_argument('--data',type=Path,default=Path.home()/'.anna-gc-piloto'/'pilot.sqlite');p.add_argument('--port',type=int,default=8787);p.add_argument('--no-browser',action='store_true');p.add_argument('--lan-address');p.add_argument('--lan-network');p.add_argument('--tls-cert',type=Path);p.add_argument('--tls-key',type=Path);p.add_argument('--prepare-installation',action='store_true');p.add_argument('--installation-info',action='store_true');p.add_argument('--request-file',type=Path);p.add_argument('--managed-pilot',action='store_true');p.add_argument('--organization');p.add_argument('--store');p.add_argument('--grant',type=Path);p.add_argument('--issuer-key',type=Path);a=p.parse_args()
    bind='127.0.0.1';network=None;tls=None
    if any((a.lan_address,a.lan_network,a.tls_cert,a.tls_key)):
        if not all((a.lan_address,a.lan_network,a.tls_cert,a.tls_key)):p.error('Modo LAN exige endereço, sub-rede e certificado/chave TLS confiáveis.')
        try:
            bind=a.lan_address;network=validate_lan(bind,a.lan_network)
            tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);tls.minimum_version=ssl.TLSVersion.TLSv1_2;tls.load_cert_chain(a.tls_cert,a.tls_key)
        except (ValueError,OSError,ssl.SSLError) as e:p.error('Configuração LAN/TLS inválida: '+str(e))
    a.data.parent.mkdir(parents=True,exist_ok=True);guard=None;trust=None
    if Database(a.data).pending_recovery():p.error('Cópia de recuperação aguardando conferência e autorização de retomada. Não inicie em paralelo ao servidor original.')
    try:
        if a.prepare_installation or a.installation_info:
            if a.prepare_installation==a.installation_info or not a.organization or not a.store or a.managed_pilot or a.grant or a.issuer_key or network:p.error('Informe somente um modo de identificação, --data, organização, loja e arquivo de solicitação opcional.')
            if a.data.resolve()==(Path.home()/'.anna-gc-piloto'/'pilot.sqlite').resolve():p.error('Use um banco gerenciado separado do banco de demonstração.')
            if a.request_file and (a.request_file.resolve()==a.data.resolve() or a.request_file.exists()):p.error('Escolha um novo arquivo de solicitação, diferente do banco. Nada foi sobrescrito.')
            db=Database(a.data,org=a.organization,store=a.store)
            if a.prepare_installation:instance=prepare_managed(db)
            else:
                if not a.data.is_file():p.error('Banco gerenciado não encontrado.')
                require_managed(db);instance=database_instance(db)
            info=json.dumps({'organization':a.organization,'store':a.store,'instance':instance,'mode':'exclusive-pilot'},ensure_ascii=False)
            if a.request_file:
                with a.request_file.open('x',encoding='utf-8') as f:f.write(info+'\n')
            print(info,flush=True);return
        if a.request_file:p.error('Arquivo de solicitação somente no modo de identificação.')
        if a.managed_pilot:
            if not all((a.organization,a.store,a.issuer_key)) or not a.data.is_file():p.error('Modo piloto gerenciado exige banco preparado, organização, loja, concessão e âncora confiável.')
            db=Database(a.data,org=a.organization,store=a.store);require_managed(db)
            if a.grant:
                with a.grant.open('r',encoding='ascii') as f:token_raw=f.read(MAX_GRANT+1).strip()
            else:token_raw=stored_grant(db)
            trust=read_public(a.issuer_key);guard=activate_grant(db,token_raw,trust);db.operator='master-'+guard.claims['sub']
        else:
            if any((a.organization,a.store,a.grant,a.issuer_key)):p.error('Use --managed-pilot ou --prepare-installation para vínculo explícito.')
            prohibit_managed_demo(a.data);db=Database(a.data);db.initialize(seed=True)
    except (RuleError,OSError,UnicodeError) as e:p.error(str(e))
    token=secrets.token_urlsafe(32);server=make_server(db,token,a.port,bind,network,tls,guard,trust)
    url=f'{"https" if tls else "http"}://{bind}:{server.server_port}/#acesso={token}'
    if tls:print('PILOTO LAN: somente sub-rede '+str(network)+'. Use certificado confiável nos terminais e pareamento. Não encaminhe a porta à Internet.',flush=True)
    print(f'AnnA Commerce PDV piloto {VERSION}. Use exclusivamente dados fictícios.\nAbra o link privado: {url}\nCtrl+C encerra o serviço; os registros ficam salvos.',flush=True)
    if not a.no_browser:webbrowser.open(url)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()
if __name__=='__main__':main()
