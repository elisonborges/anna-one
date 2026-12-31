"""AnnA Commerce offline launcher. Configuration is local; no database changes."""
import contextlib, hmac, ipaddress, json, os, pathlib, secrets, ssl, subprocess, sys, tempfile, threading, time, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

ROOT=pathlib.Path(__file__).resolve().parent
DEFAULT_CONFIG=pathlib.Path.home()/'.anna-gc-piloto'/'launcher.json'
PRIVATE=tuple(ipaddress.ip_network(x) for x in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16'))
class SetupError(ValueError): pass

def check(ok,message):
    if not ok:raise SetupError(message)

def private_address(value):
    check(isinstance(value,str),'Informe um endereço IPv4 privado.')
    try: address=ipaddress.IPv4Address(value)
    except (ValueError,TypeError):raise SetupError('Informe um endereço IPv4 privado, por exemplo 192.168.1.20.') from None
    check(any(address in n for n in PRIVATE),'Use apenas um endereço privado da rede da loja.')
    return address

def local_file(value):
    check(isinstance(value,str) and 0<len(value)<=1024 and not any(ord(c)<32 for c in value),'Informe um arquivo local válido.')
    # Never resolve a UNC/device path: that can initiate an unintended network request.
    check(not value.startswith(('//','\\\\','\\\\?','\\\\.')),'Selecione um arquivo no próprio computador, não em pasta de rede.')
    p=pathlib.Path(value);check(p.is_absolute() and p.is_file(),'Arquivo local não encontrado. Confira o caminho.')
    return str(p)

def validate_config(data):
    check(isinstance(data,dict),'Configuração inválida.')
    mode=data.get('mode');check(mode in ('single','server','client'),'Escolha a função deste computador.')
    if mode=='single':
        check(set(data)=={'mode'},'Configuração local contém campos inesperados.')
        return {'mode':mode}
    expected={'mode','address','port','confirmed'} | ({'network','certificate','key'} if mode=='server' else set())
    check(set(data)==expected and data.get('confirmed') is True,'Confirme a configuração de rede autorizada.')
    address=private_address(data['address']);port=data['port'];check(type(port) is int and 1024<=port<=65535,'Informe uma porta de 1024 a 65535.')
    result={'mode':mode,'address':str(address),'port':port,'confirmed':True}
    if mode=='server':
        check(isinstance(data['network'],str),'Informe a sub-rede privada autorizada.')
        try: net=ipaddress.IPv4Network(data['network'],strict=True)
        except (ValueError,TypeError):raise SetupError('Informe a sub-rede autorizada, por exemplo 192.168.1.0/24.') from None
        check(any(net.subnet_of(n) for n in PRIVATE) and 16<=net.prefixlen<=30 and address in net and address not in (net.network_address,net.broadcast_address),'O endereço e a sub-rede privada devem ser compatíveis.')
        cert=local_file(data['certificate']);key=local_file(data['key'])
        # Do not prompt for a passphrase, enroll a CA, or bypass certificate trust.
        # Encrypted keys must be prepared by the authorized technician.
        try:
            context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.minimum_version=ssl.TLSVersion.TLSv1_2
            context.load_cert_chain(cert,key,password=lambda:'')
            # Bundled CPython parser: check identity and validity only, never
            # change the operating system trust store or waive verification.
            info=ssl._ssl._test_decode_cert(cert)
            check(('IP Address',str(address)) in info.get('subjectAltName',()),'O certificado TLS não identifica o IP informado.')
            check(ssl.cert_time_to_seconds(info['notBefore'])<=time.time()<ssl.cert_time_to_seconds(info['notAfter']),'Certificado TLS expirado ou ainda não válido.')
        except SetupError:raise
        except (OSError,ssl.SSLError,ValueError,AttributeError,KeyError):raise SetupError('Certificado ou chave TLS inválidos/incompatíveis. Solicite a conferência do responsável técnico.') from None
        result.update(network=str(net),certificate=cert,key=key)
    return result

def read_config(path):
    if not path.exists():return None
    with path.open('rb') as f:raw=f.read(8193)
    check(len(raw)<=8192,'Configuração anterior inválida; reconfigure sem alterar o banco.')
    try:return validate_config(json.loads(raw))
    except (UnicodeError,json.JSONDecodeError):raise SetupError('Configuração anterior inválida; reconfigure sem alterar o banco.') from None

def save_config(path,data):
    result=validate_config(data);path.parent.mkdir(parents=True,exist_ok=True)
    fd,temp=tempfile.mkstemp(prefix='.launcher-',dir=path.parent)
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as f:
            json.dump(result,f,ensure_ascii=False);f.flush();os.fsync(f.fileno())
        os.replace(temp,path)
    finally:
        if os.path.exists(temp):os.unlink(temp)
    return result

def launch_plan(config):
    c=validate_config(config);mode=c['mode']
    if mode=='client':return ('browser',f"https://{c['address']}:{c['port']}/")
    args=[sys.executable,'-X','utf8','-B',str(ROOT/'server.py')]
    if mode=='server':args+=['--lan-address',c['address'],'--lan-network',c['network'],'--port',str(c['port']),'--tls-cert',c['certificate'],'--tls-key',c['key']]
    return ('server',args)

@contextlib.contextmanager
def server_lock(path):
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('a+b') as file:
        if file.seek(0,os.SEEK_END)==0:file.write(b'0');file.flush()
        file.seek(0)
        try:
            if os.name=='nt':
                import msvcrt
                msvcrt.locking(file.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl
                fcntl.flock(file.fileno(),fcntl.LOCK_EX|fcntl.LOCK_NB)
        except OSError:raise SetupError('Outra instância do PDV está aberta neste usuário. Encerre antes de continuar.') from None
        try:yield
        finally:
            file.seek(0)
            if os.name=='nt':msvcrt.locking(file.fileno(),msvcrt.LK_UNLCK,1)
            else:fcntl.flock(file.fileno(),fcntl.LOCK_UN)

def start(config,open_browser=webbrowser.open,run=subprocess.call,lock_path=None):
    mode,target=launch_plan(config)
    if mode=='browser':
        if not open_browser(target):print('Abra no navegador: '+target,flush=True)
        return 0
    with server_lock(lock_path or DEFAULT_CONFIG.with_name('pdv-start.lock')):return run(target,cwd=ROOT)

def wizard(path=DEFAULT_CONFIG,open_browser=webbrowser.open,timeout=600):
    token=secrets.token_urlsafe(32);done=threading.Event();gate=threading.Lock();result=[]
    try:previous=read_config(path)
    except (SetupError,OSError):previous=None
    assets={'/':('setup.html','text/html; charset=utf-8'),'/setup.html':('setup.html','text/html; charset=utf-8'),'/setup.css':('setup.css','text/css; charset=utf-8'),'/setup.js':('setup.js','text/javascript; charset=utf-8'),'/logo.svg':('logo.svg','image/svg+xml')}
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def send(self,status,data,kind='application/json; charset=utf-8'):
            if not isinstance(data,bytes):data=json.dumps(data,ensure_ascii=False).encode()
            self.send_response(status);self.send_header('Content-Type',kind);self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.send_header('Referrer-Policy','no-referrer');self.send_header('X-Content-Type-Options','nosniff');self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");self.end_headers();self.wfile.write(data)
        def trusted(self):return self.client_address[0]=='127.0.0.1' and self.headers.get('Host')==f'127.0.0.1:{self.server.server_port}'
        def authorized(self):return self.trusted() and hmac.compare_digest(self.headers.get('Authorization','').encode(),('Bearer '+token).encode())
        def do_GET(self):
            if not self.trusted():return self.send(403,{'error':'Origem não autorizada.'})
            route=urlsplit(self.path).path
            if route in assets:
                name,kind=assets[route];return self.send(200,(ROOT/'web'/name).read_bytes(),kind)
            if route=='/api/config':
                if not self.authorized():return self.send(401,{'error':'Abra o endereço privado do assistente.'})
                return self.send(200,previous or {'mode':'single'})
            return self.send(404,{'error':'Página não encontrada.'})
        def do_POST(self):
            if not self.authorized() or self.headers.get('Origin')!=f'http://127.0.0.1:{self.server.server_port}' or self.headers.get('Content-Type','').split(';')[0]!='application/json':return self.send(403,{'error':'Origem não autorizada.'})
            if self.path!='/api/config':return self.send(404,{'error':'Página não encontrada.'})
            with gate:
                if done.is_set():return self.send(409,{'error':'Configuração já concluída.'})
                try:
                    size=int(self.headers.get('Content-Length','0'));check(0<size<=8192,'Configuração inválida.')
                    raw=self.rfile.read(size);check(len(raw)==size,'Configuração incompleta.')
                    config=save_config(path,json.loads(raw))
                except (SetupError,ValueError,UnicodeError,OSError) as e:
                    message=str(e) if isinstance(e,SetupError) else 'Não foi possível salvar a configuração local.'
                    return self.send(400,{'error':message})
                result.append(config)
                try:self.send(200,{'saved':True})
                finally:done.set()
    class LocalWizard(ThreadingHTTPServer):
        def get_request(self):
            sock,addr=super().get_request();sock.settimeout(10);return sock,addr
    with LocalWizard(('127.0.0.1',0),Handler) as server:
        server.timeout=.2;url=f'http://127.0.0.1:{server.server_port}/#config={token}'
        print('Assistente AnnA Commerce: '+url,flush=True);open_browser(url)
        deadline=time.monotonic()+timeout
        while not done.is_set() and time.monotonic()<deadline:server.handle_request()
    return result[0] if result else None

def main(argv=None):
    argv=list(sys.argv[1:] if argv is None else argv)
    # Preserve all documented CLI flags for the technician; no shell interpolation.
    if argv and argv!=['--configure']:
        return subprocess.call([sys.executable,'-X','utf8','-B',str(ROOT/'server.py'),*argv],cwd=ROOT)
    config=None
    if not argv:
        try:config=read_config(DEFAULT_CONFIG)
        except (SetupError,OSError) as e:print('Reconfigure a instalação: '+str(e),flush=True)
    if config is None:config=wizard()
    if config is None:print('Configuração cancelada ou expirada. Nenhum servidor iniciado.',flush=True);return 0
    try:return start(config)
    except SetupError as e:print(str(e),flush=True);return 1
if __name__=='__main__':raise SystemExit(main())
