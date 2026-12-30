"""AnnA Gestão Comercial — local pilot. SQLite, no cloud, integer centavos/thousandths."""
import hashlib, json, sqlite3, uuid, re
from datetime import datetime, timezone
from contextlib import contextmanager

VERSION='0.1.0'
ORG='anna-one-piloto'
STORE='loja-ficticia'
TERMINAL='PDV-01'
OPERATOR='operador-piloto'
MAX_CENTS=100_000_000
MAX_QTY=1_000_000
METHODS={'dinheiro','pix_manual','debito_manual','credito_manual'}

class RuleError(ValueError): pass
def require(ok,msg):
    if not ok: raise RuleError(msg)
def integer(v,lo=0,hi=MAX_CENTS):
    require(type(v) is int and lo<=v<=hi,'Número fora dos limites ou inválido.')
    return v
def txt(v,name,limit=120):
    require(isinstance(v,str) and 0<len(v.strip())<=limit,f'{name} inválido.')
    return v.strip()
def ident(v):
    require(isinstance(v,str) and bool(re.fullmatch(r'[A-Za-z0-9_-]{1,64}',v)),'Identificador inválido.')
    return v
def now(): return datetime.now(timezone.utc).isoformat(timespec='milliseconds')
def new_id(): return str(uuid.uuid4())
def request_id(v):
    try: u=uuid.UUID(v);require(str(u)==v and u.version==4,'Identificador da operação inválido.')
    except (ValueError,TypeError,AttributeError): raise RuleError('Identificador da operação inválido.')
    return v
def amount(price,qty):
    return integer((integer(price)*integer(qty,1,MAX_QTY)+500)//1000)
def price_by_percent(cost,bps,kind):
    integer(cost,1);integer(bps,0,100_000)
    if kind=='markup': return integer((cost*(10000+bps)+5000)//10000)
    require(kind=='margin' and bps<10000,'Margem deve ser menor que 100%.')
    den=10000-bps
    return integer((cost*10000+den//2)//den)
def canonical(obj): return json.dumps(obj,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)
def as_dict(row): return dict(row) if row else None

SCHEMA="""
CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE stores(org TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(org,id));
CREATE TABLE products(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,sku TEXT NOT NULL,name TEXT NOT NULL,cost INTEGER NOT NULL CHECK(cost>=0),price INTEGER NOT NULL CHECK(price>=0),revision INTEGER NOT NULL CHECK(revision>=1),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),PRIMARY KEY(org,store,id),UNIQUE(org,store,sku),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE TABLE price_history(org TEXT NOT NULL,store TEXT NOT NULL,product TEXT NOT NULL,revision INTEGER NOT NULL,cost INTEGER NOT NULL,price INTEGER NOT NULL,at TEXT NOT NULL,PRIMARY KEY(org,store,product,revision),FOREIGN KEY(org,store,product) REFERENCES products(org,store,id));
CREATE TABLE customers(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE TABLE shifts(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,terminal TEXT NOT NULL,operator TEXT NOT NULL,opened_at TEXT NOT NULL,opening INTEGER NOT NULL CHECK(opening>=0),closed_at TEXT,counted INTEGER,expected INTEGER,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store) REFERENCES stores(org,id),CHECK((closed_at IS NULL AND counted IS NULL AND expected IS NULL) OR (closed_at IS NOT NULL AND counted>=0 AND expected IS NOT NULL)));
CREATE UNIQUE INDEX one_open_shift ON shifts(org,store,terminal) WHERE closed_at IS NULL;
CREATE TABLE sales(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,shift TEXT NOT NULL,terminal TEXT NOT NULL,operator TEXT NOT NULL,created_at TEXT NOT NULL,total INTEGER NOT NULL CHECK(total>=0),customer TEXT,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store,shift) REFERENCES shifts(org,store,id),FOREIGN KEY(org,store,customer) REFERENCES customers(org,store,id));
CREATE TABLE sale_items(org TEXT NOT NULL,store TEXT NOT NULL,sale TEXT NOT NULL,line INTEGER NOT NULL,product TEXT NOT NULL,sku TEXT NOT NULL,name TEXT NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),unit_cost INTEGER NOT NULL,unit_price INTEGER NOT NULL,total INTEGER NOT NULL,price_revision INTEGER NOT NULL,PRIMARY KEY(org,store,sale,line),FOREIGN KEY(org,store,sale) REFERENCES sales(org,store,id),FOREIGN KEY(org,store,product) REFERENCES products(org,store,id));
CREATE TABLE payments(org TEXT NOT NULL,store TEXT NOT NULL,sale TEXT NOT NULL,method TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(org,store,sale,method),FOREIGN KEY(org,store,sale) REFERENCES sales(org,store,id));
CREATE TABLE movements(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,product TEXT NOT NULL,delta INTEGER NOT NULL CHECK(delta<>0),source TEXT NOT NULL,source_id TEXT NOT NULL,line INTEGER NOT NULL,reason TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(org,store,id),UNIQUE(org,store,source,source_id,line),FOREIGN KEY(org,store,product) REFERENCES products(org,store,id));
CREATE INDEX movement_product ON movements(org,store,product);
CREATE TABLE cash_events(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,shift TEXT NOT NULL,delta INTEGER NOT NULL CHECK(delta<>0),reason TEXT NOT NULL,at TEXT NOT NULL,operator TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store,shift) REFERENCES shifts(org,store,id));
CREATE TABLE commands(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL,hash TEXT NOT NULL,response TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE TABLE outbox(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'local_only' CHECK(status='local_only'),PRIMARY KEY(org,store,id),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE TABLE audit(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL,actor TEXT NOT NULL,terminal TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE TABLE draft_receipts(org TEXT NOT NULL,store TEXT NOT NULL,source_key TEXT NOT NULL,payload_hash TEXT NOT NULL,summary TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(org,store,source_key),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE INDEX product_name ON products(org,store,active,name);
CREATE INDEX sales_shift ON sales(org,store,shift);
"""

class Database:
    def __init__(self,path,org=ORG,store=STORE,terminal=TERMINAL,operator=OPERATOR):
        self.path=str(path); self.scope=(ident(org),ident(store)); self.terminal=ident(terminal);self.operator=ident(operator)
    @contextmanager
    def connect(self):
        con=sqlite3.connect(self.path,timeout=10,isolation_level=None)
        con.row_factory=sqlite3.Row;con.execute('PRAGMA foreign_keys=ON');con.execute('PRAGMA busy_timeout=10000');con.execute('PRAGMA synchronous=FULL')
        try: yield con
        finally: con.close()
    def initialize(self,seed=False):
        with self.connect() as c:
            found=c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall()
            if not found:
                c.execute('PRAGMA journal_mode=WAL')
                c.executescript('BEGIN IMMEDIATE;'+SCHEMA+"INSERT INTO meta VALUES('format','anna-gc-pilot-v1');COMMIT;")
            else:
                try: marker=c.execute("SELECT value FROM meta WHERE key='format'").fetchone()
                except sqlite3.Error: raise RuleError('Banco não pertence ao piloto AnnA; não foi alterado.')
                require(marker and marker[0]=='anna-gc-pilot-v1','Banco incompatível; não foi alterado.')
            c.execute('BEGIN IMMEDIATE')
            try:
                c.execute("INSERT OR IGNORE INTO meta VALUES('instance',?)",(new_id(),))
                c.execute('INSERT OR IGNORE INTO stores VALUES(?,?,?)',(*self.scope,'Loja fictícia'))
                if seed and not c.execute("SELECT 1 FROM meta WHERE key=?",('seed:'+':'.join(self.scope),)).fetchone():
                    for sku,name,cost,price,qty in [('7890001','Arroz 1 kg',450,699,10_000),('7890002','Feijão 1 kg',530,899,5_000),('7890003','Água 500 ml',100,250,0)]:
                        pid=new_id();c.execute('INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)',(*self.scope,pid,sku,name,cost,price,1))
                        c.execute('INSERT INTO price_history VALUES(?,?,?,?,?,?,?)',(*self.scope,pid,1,cost,price,now()))
                        if qty:c.execute('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,new_id(),pid,qty,'seed',pid,1,'Estoque fictício inicial',now()))
                    c.execute('INSERT INTO meta VALUES(?,?)',('seed:'+':'.join(self.scope),'1'))
                c.commit()
            except: c.rollback();raise
    def command(self,kind,rid,data,fn):
        rid=request_id(rid);digest=hashlib.sha256(canonical({'kind':kind,'data':data,'terminal':self.terminal,'operator':self.operator}).encode()).hexdigest()
        with self.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            try:
                prior=c.execute('SELECT kind,hash,response FROM commands WHERE org=? AND store=? AND id=?',(*self.scope,rid)).fetchone()
                if prior:
                    require(prior['kind']==kind and prior['hash']==digest,'Identificador já utilizado com outros dados. Não repita a operação.')
                    c.commit();return json.loads(prior['response'])
                result=fn(c,rid,data)
                c.execute('INSERT INTO commands VALUES(?,?,?,?,?,?)',(*self.scope,rid,kind,digest,canonical(result)))
                c.execute('INSERT INTO audit VALUES(?,?,?,?,?,?,?)',(*self.scope,rid,kind,self.operator,self.terminal,now()))
                c.execute('INSERT INTO outbox VALUES(?,?,?,?,?,?,?)',(*self.scope,rid,'anna.gc.'+kind+'.v1',canonical(result),now(),'local_only'))
                c.commit();return result
            except: c.rollback();raise
    def product(self,c,pid):
        r=c.execute('SELECT * FROM products WHERE org=? AND store=? AND id=?',(*self.scope,ident(pid))).fetchone()
        require(r and r['active'],'Produto indisponível nesta loja.')
        return r
    def stock(self,c,pid):
        return c.execute('SELECT COALESCE(sum(delta),0) FROM movements WHERE org=? AND store=? AND product=?',(*self.scope,pid)).fetchone()[0]
    def catalog(self,q=''):
        q=str(q).strip()[:100]
        with self.connect() as c:
            rows=c.execute("SELECT p.id,p.sku,p.name,p.cost,p.price,p.revision,COALESCE((SELECT sum(delta) FROM movements m WHERE m.org=p.org AND m.store=p.store AND m.product=p.id),0) stock FROM products p WHERE org=? AND store=? AND active=1 AND (sku LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\') ORDER BY CASE WHEN sku=? THEN 0 ELSE 1 END,name LIMIT 60",(*self.scope,*(['%'+q.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')+'%']*2),q)).fetchall()
            return [dict(r) for r in rows]
    def save_product(self,rid,d):
        def op(c,rid,d):
            sku=txt(d.get('sku'),'Código',64);name=txt(d.get('name'),'Nome');cost=integer(d.get('cost'));price=integer(d.get('price'))
            pid=d.get('id')
            if pid:
                p=self.product(c,pid);require(integer(d.get('revision'),1)==p['revision'],'Cadastro alterado; atualize a tela.')
                rev=p['revision']+1
                c.execute('UPDATE products SET sku=?,name=?,cost=?,price=?,revision=? WHERE org=? AND store=? AND id=?',(sku,name,cost,price,rev,*self.scope,pid))
            else:
                pid=new_id();rev=1;c.execute('INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)',(*self.scope,pid,sku,name,cost,price,rev))
            c.execute('INSERT INTO price_history VALUES(?,?,?,?,?,?,?)',(*self.scope,pid,rev,cost,price,now()))
            return {'id':pid,'revision':rev,'sku':sku,'name':name,'cost':cost,'price':price}
        try:return self.command('product',rid,d,op)
        except sqlite3.IntegrityError: raise RuleError('Código já cadastrado ou dados incompatíveis.')
    def adjust(self,rid,d):
        def op(c,rid,d):
            p=self.product(c,d.get('id'));delta=integer(d.get('delta'),-MAX_QTY,MAX_QTY);require(delta!=0,'Movimento não pode ser zero.');reason=txt(d.get('reason'),'Motivo')
            c.execute('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,p['id'],delta,'adjustment',rid,1,reason,now()))
            return {'id':p['id'],'delta':delta,'stock':self.stock(c,p['id'])}
        return self.command('adjustment',rid,d,op)
    def save_customer(self,rid,d):
        def op(c,rid,d):
            name=txt(d.get('name'),'Nome');cid=new_id();c.execute('INSERT INTO customers VALUES(?,?,?,?)',(*self.scope,cid,name));return {'id':cid,'name':name}
        return self.command('customer',rid,d,op)
    def current(self,c):
        return c.execute('SELECT * FROM shifts WHERE org=? AND store=? AND terminal=? AND closed_at IS NULL',(*self.scope,self.terminal)).fetchone()
    def open(self,rid,d):
        def op(c,rid,d):
            require(not self.current(c),'O caixa já está aberto.');opening=integer(d.get('opening'))
            c.execute('INSERT INTO shifts(org,store,id,terminal,operator,opened_at,opening) VALUES(?,?,?,?,?,?,?)',(*self.scope,rid,self.terminal,self.operator,now(),opening))
            return self.report(c,rid)
        return self.command('open',rid,d,op)
    def report(self,c,sid):
        s=c.execute('SELECT * FROM shifts WHERE org=? AND store=? AND id=? AND terminal=?',(*self.scope,ident(sid),self.terminal)).fetchone();require(s,'Turno não encontrado.')
        rows=c.execute('SELECT p.method,sum(p.amount) total FROM payments p JOIN sales s ON s.org=p.org AND s.store=p.store AND s.id=p.sale WHERE s.org=? AND s.store=? AND s.shift=? GROUP BY p.method',(*self.scope,sid)).fetchall()
        methods={m:0 for m in sorted(METHODS)};methods.update({r['method']:r['total'] for r in rows})
        cash=c.execute('SELECT COALESCE(sum(CASE WHEN delta>0 THEN delta ELSE 0 END),0) supplies,COALESCE(-sum(CASE WHEN delta<0 THEN delta ELSE 0 END),0) withdrawals FROM cash_events WHERE org=? AND store=? AND shift=?',(*self.scope,sid)).fetchone()
        count=c.execute('SELECT count(*) FROM sales WHERE org=? AND store=? AND shift=?',(*self.scope,sid)).fetchone()[0]
        expected=s['opening']+methods['dinheiro']+cash['supplies']-cash['withdrawals']
        return {'shift':sid,'operator':s['operator'],'terminal':s['terminal'],'opening':s['opening'],'openedAt':s['opened_at'],'closedAt':s['closed_at'],'methods':methods,'gross':sum(methods.values()),'sales':count,'supplies':cash['supplies'],'withdrawals':cash['withdrawals'],'expected':expected,'counted':s['counted'],'difference':None if s['counted'] is None else s['counted']-expected}
    def state(self):
        with self.connect() as c:
            s=self.current(c)
            last=c.execute('SELECT id FROM shifts WHERE org=? AND store=? AND terminal=? AND closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 1',(*self.scope,self.terminal)).fetchone()
            return {'version':VERSION,'instance':c.execute("SELECT value FROM meta WHERE key='instance'").fetchone()[0],'store':'Loja fictícia','terminal':self.terminal,'operator':self.operator,'pilot':True,'current':self.report(c,s['id']) if s else None,'last':self.report(c,last['id']) if last else None}
    def shift_for(self,c,d):
        s=self.current(c);require(s and d.get('shift')==s['id'] and s['operator']==self.operator,'Abra ou atualize o turno deste caixa.');return s
    def cash(self,rid,d):
        def op(c,rid,d):
            s=self.shift_for(c,d);delta=integer(d.get('delta'),-MAX_CENTS,MAX_CENTS);require(delta!=0,'Informe valor.');reason=txt(d.get('reason'),'Motivo')
            require(self.report(c,s['id'])['expected']+delta>=0,'Sangria superior ao dinheiro esperado.')
            c.execute('INSERT INTO cash_events VALUES(?,?,?,?,?,?,?,?)',(*self.scope,rid,s['id'],delta,reason,now(),self.operator))
            return self.report(c,s['id'])
        return self.command('cash',rid,d,op)
    def close(self,rid,d):
        def op(c,rid,d):
            s=self.shift_for(c,d);counted=integer(d.get('counted'));r=self.report(c,s['id'])
            c.execute('UPDATE shifts SET closed_at=?,counted=?,expected=? WHERE org=? AND store=? AND id=?',(now(),counted,r['expected'],*self.scope,s['id']))
            return self.report(c,s['id'])
        return self.command('close',rid,d,op)
    def sale(self,rid,d):
        def op(c,rid,d):
            s=self.shift_for(c,d);items=d.get('items');require(isinstance(items,list) and 1<=len(items)<=99,'Informe itens.')
            require(all(isinstance(x,dict) for x in items),'Item inválido.')
            ids=[ident(x.get('id')) for x in items];require(len(set(ids))==len(ids),'Agrupe o mesmo produto em uma linha.')
            lines=[];total=0
            for i in items:
                p=self.product(c,i['id']);qty=integer(i.get('qty'),1,MAX_QTY)
                require(type(i.get('revision')) is int and i['revision']==p['revision'],'Preço alterado; revise o carrinho.')
                sub=amount(p['price'],qty);total=integer(total+sub)
                lines.append((p,qty,sub))
            require(total>0,'Venda deve ter valor positivo.')
            tender=d.get('payments');require(isinstance(tender,list) and 1<=len(tender)<=len(METHODS) and all(isinstance(x,dict) for x in tender),'Pagamento inválido.')
            amounts={}
            for t in tender:
                method=t.get('method');require(isinstance(method,str) and method in METHODS and method not in amounts,'Forma inválida ou repetida.');amounts[method]=integer(t.get('amount'),1)
            require(sum(amounts.values())==total,'Soma dos recebimentos difere do total.')
            received=integer(d.get('cashReceived',amounts.get('dinheiro',0)));require(received>=amounts.get('dinheiro',0) and ('dinheiro' in amounts or received==0),'Troco somente sobre dinheiro.')
            cid=d.get('customer')
            if cid:require(c.execute('SELECT 1 FROM customers WHERE org=? AND store=? AND id=?',(*self.scope,ident(cid))).fetchone(),'Cliente de outra loja ou inexistente.')
            c.execute('INSERT INTO sales VALUES(?,?,?,?,?,?,?,?,?)',(*self.scope,rid,s['id'],self.terminal,self.operator,now(),total,cid or None))
            warnings=[];receipt=[]
            for n,(p,qty,sub) in enumerate(lines,1):
                c.execute('INSERT INTO sale_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,n,p['id'],p['sku'],p['name'],qty,p['cost'],p['price'],sub,p['revision']))
                c.execute('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,new_id(),p['id'],-qty,'sale',rid,n,'Venda local',now()))
                stock=self.stock(c,p['id'])
                if stock<0:warnings.append({'product':p['name'],'stock':stock})
                receipt.append({'name':p['name'],'sku':p['sku'],'qty':qty,'price':p['price'],'total':sub})
            for method,value in amounts.items():c.execute('INSERT INTO payments VALUES(?,?,?,?,?)',(*self.scope,rid,method,value))
            return {'id':rid,'shift':s['id'],'total':total,'payments':amounts,'change':received-amounts.get('dinheiro',0),'warnings':warnings,'items':receipt,'fiscalStatus':'not_issued','paymentStatus':'manual_record_only'}
        return self.command('sale',rid,d,op)
    def import_draft_preview(self,d):
        """Validate a Beauty Pro draft; only preview, never post or create a sale."""
        require(isinstance(d,dict) and d.get('schema')=='anna.commercial.attendance-draft.v1' and d.get('source')=='anna-barber' and d.get('status')=='draft_only' and d.get('currency')=='BRL' and d.get('paymentStatus')=='not_registered' and d.get('fiscalStatus')=='not_issued','Comanda incompatível.')
        require(d.get('organizationId')==self.scope[0] and d.get('unitId')==self.scope[1],'Comanda fora do escopo desta loja.')
        key=txt(d.get('idempotencyKey'),'Chave',150);require(key.startswith('anna-barber:'),'Origem inválida.')
        its=d.get('items');require(isinstance(its,list) and 1<=len(its)<=99,'Itens inválidos.')
        total=0
        for i in its:
            require(isinstance(i,dict) and type(i.get('quantity')) is int and i['quantity']==1,'Quantidade inválida.')
            txt(i.get('title'),'Serviço');total=integer(total+integer(i.get('unitPriceCents')))
        require(total==integer(d.get('totalCents')),'Total incompatível.')
        return {'sourceKey':key,'totalCents':total,'status':'preview_only','paymentStatus':'not_registered','fiscalStatus':'not_issued'}
