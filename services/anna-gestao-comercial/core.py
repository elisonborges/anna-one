"""AnnA Commerce — local pilot. SQLite, no cloud, integer centavos/thousandths."""
import hashlib, json, sqlite3, uuid, re, os, base64, struct, binascii, zlib, tempfile, secrets, hmac
from pathlib import Path
from datetime import datetime, timezone, date, timedelta
from contextlib import contextmanager, closing

VERSION='0.2.54'
ORG='anna-one-piloto'
STORE='loja-ficticia'
TERMINAL='PDV-01'
OPERATOR='operador-piloto'
MAX_CENTS=100_000_000
MAX_QTY=1_000_000
MAX_BACKUP_BYTES=64*1024*1024
STORE_SEGMENTS={'general','market','pet','agro','construction','pharmacy','water-gas','auto-parts','workshop','beauty','food'}
RECEIPT_METHODS={'dinheiro','pix_manual','debito_manual','credito_manual'}
METHODS=RECEIPT_METHODS|{'fiado'}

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
def brand_logo(v):
    # Only a bounded, small PNG; never store executable SVG/HTML or remote URLs.
    if v is None: return None
    require(isinstance(v,str) and len(v)<=60000 and v.startswith('data:image/png;base64,'),'Logomarca inválida. Use PNG ou JPG pela tela.')
    try: raw=base64.b64decode(v[22:],validate=True)
    except (ValueError,binascii.Error): raise RuleError('Logomarca inválida.')
    require(len(raw)>=45 and raw[:8]==b'\x89PNG\r\n\x1a\n','Logomarca inválida.')
    offset=8; width=height=0; data_seen=False; end=False; compressed=bytearray()
    while offset+12<=len(raw):
        size=struct.unpack('>I',raw[offset:offset+4])[0]
        require(size<=len(raw)-offset-12,'PNG inválido.')
        chunk=raw[offset+4:offset+8]; data=raw[offset+8:offset+8+size]
        crc=struct.unpack('>I',raw[offset+8+size:offset+12+size])[0]
        require(binascii.crc32(chunk+data)&0xffffffff==crc,'PNG inválido.')
        if offset==8:
            require(chunk==b'IHDR' and size==13,'PNG inválido.')
            width,height=struct.unpack('>II',data[:8])
            require(1<=width<=96 and 1<=height<=96 and data[8:]==bytes([8,6,0,0,0]),'Dimensões ou formato da logomarca inválidos.')
        elif chunk==b'IDAT': data_seen=True;compressed.extend(data)
        elif chunk==b'IEND':
            require(size==0 and data_seen and offset+12==len(raw),'PNG inválido.')
            end=True;break
        else:
            require(chunk in (b'sRGB',b'gAMA',b'cHRM',b'pHYs',b'sBIT'),'PNG inválido.')
        offset+=size+12
    require(end,'PNG inválido.')
    row=1+4*width; expected=row*height
    try:
        decoder=zlib.decompressobj(); pixels=decoder.decompress(compressed,expected+1)
        require(decoder.eof and not decoder.unused_data and len(pixels)==expected and all(pixels[i]<=4 for i in range(0,expected,row)),'PNG inválido.')
    except zlib.error: raise RuleError('PNG inválido.')
    return v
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

# Additive second release. Keep v1 layout and commands untouched.
SCHEMA_V2="""
CREATE TABLE IF NOT EXISTS purchases(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,supplier TEXT NOT NULL,doc TEXT,doc_key TEXT,received_at TEXT NOT NULL,total INTEGER NOT NULL CHECK(total>=0),operator TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE UNIQUE INDEX IF NOT EXISTS purchase_document_unique ON purchases(org,store,doc_key) WHERE doc_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS purchase_items(org TEXT NOT NULL,store TEXT NOT NULL,purchase TEXT NOT NULL,line INTEGER NOT NULL,product TEXT NOT NULL,sku TEXT NOT NULL,name TEXT NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),unit_cost INTEGER NOT NULL CHECK(unit_cost>=0),total INTEGER NOT NULL CHECK(total>=0),price_revision INTEGER NOT NULL,PRIMARY KEY(org,store,purchase,line),FOREIGN KEY(org,store,purchase) REFERENCES purchases(org,store,id),FOREIGN KEY(org,store,product) REFERENCES products(org,store,id));
CREATE INDEX IF NOT EXISTS sales_date ON sales(org,store,created_at,terminal,operator);
CREATE INDEX IF NOT EXISTS purchase_date ON purchases(org,store,received_at);
"""
# Count records preserve even exact counts. Movements are append-only and link to a count.
SCHEMA_V3="""
CREATE TABLE IF NOT EXISTS stock_counts(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,product TEXT NOT NULL,sku TEXT NOT NULL,name TEXT NOT NULL,expected INTEGER NOT NULL,counted INTEGER NOT NULL CHECK(counted>=0),delta INTEGER NOT NULL CHECK(delta=counted-expected),reason TEXT NOT NULL,at TEXT NOT NULL,operator TEXT NOT NULL,terminal TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store,product) REFERENCES products(org,store,id));
CREATE INDEX IF NOT EXISTS stock_count_date ON stock_counts(org,store,product,at);
CREATE INDEX IF NOT EXISTS stock_movement_date ON movements(org,store,at);
"""
# Append-only returns. Original sales, payments and closed shifts are never rewritten.
SCHEMA_V5="""
CREATE TABLE IF NOT EXISTS returns(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,sale TEXT NOT NULL,shift TEXT NOT NULL,terminal TEXT NOT NULL,operator TEXT NOT NULL,at TEXT NOT NULL,reason TEXT NOT NULL,total INTEGER NOT NULL CHECK(total>=0),PRIMARY KEY(org,store,id),UNIQUE(org,store,id,sale),FOREIGN KEY(org,store,sale) REFERENCES sales(org,store,id),FOREIGN KEY(org,store,shift) REFERENCES shifts(org,store,id));
CREATE TABLE IF NOT EXISTS return_items(org TEXT NOT NULL,store TEXT NOT NULL,return_id TEXT NOT NULL,sale TEXT NOT NULL,line INTEGER NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),restock INTEGER NOT NULL CHECK(restock IN (0,1)),total INTEGER NOT NULL CHECK(total>=0),cost_reversal INTEGER NOT NULL CHECK(cost_reversal>=0),PRIMARY KEY(org,store,return_id,line),FOREIGN KEY(org,store,return_id,sale) REFERENCES returns(org,store,id,sale),FOREIGN KEY(org,store,sale,line) REFERENCES sale_items(org,store,sale,line));
CREATE TABLE IF NOT EXISTS return_payments(org TEXT NOT NULL,store TEXT NOT NULL,return_id TEXT NOT NULL,method TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(org,store,return_id,method),FOREIGN KEY(org,store,return_id) REFERENCES returns(org,store,id));
CREATE INDEX IF NOT EXISTS return_sale_idx ON returns(org,store,sale);
CREATE INDEX IF NOT EXISTS return_shift_idx ON returns(org,store,shift);
CREATE INDEX IF NOT EXISTS return_date_idx ON returns(org,store,at,terminal,operator);
CREATE INDEX IF NOT EXISTS return_line_idx ON return_items(org,store,sale,line);
"""
SCHEMA_V6="""
CREATE TABLE IF NOT EXISTS quotes(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,customer_label TEXT NOT NULL,created_at TEXT NOT NULL,expires_on TEXT NOT NULL,operator TEXT NOT NULL,terminal TEXT NOT NULL,total INTEGER NOT NULL CHECK(total>0),PRIMARY KEY(org,store,id),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE TABLE IF NOT EXISTS quote_items(org TEXT NOT NULL,store TEXT NOT NULL,quote TEXT NOT NULL,line INTEGER NOT NULL,product TEXT NOT NULL,sku TEXT NOT NULL,name TEXT NOT NULL,unit TEXT NOT NULL CHECK(unit IN ('un','kg')),qty INTEGER NOT NULL CHECK(qty>0),price INTEGER NOT NULL CHECK(price>=0),revision INTEGER NOT NULL,total INTEGER NOT NULL CHECK(total>=0),PRIMARY KEY(org,store,quote,line),FOREIGN KEY(org,store,quote) REFERENCES quotes(org,store,id),FOREIGN KEY(org,store,product) REFERENCES products(org,store,id));
CREATE TABLE IF NOT EXISTS quote_closures(org TEXT NOT NULL,store TEXT NOT NULL,quote TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('cancelled','converted')),sale TEXT,reason TEXT NOT NULL,at TEXT NOT NULL,operator TEXT NOT NULL,terminal TEXT NOT NULL,PRIMARY KEY(org,store,quote),UNIQUE(org,store,sale),FOREIGN KEY(org,store,quote) REFERENCES quotes(org,store,id),FOREIGN KEY(org,store,sale) REFERENCES sales(org,store,id),CHECK((kind='converted' AND sale IS NOT NULL) OR (kind='cancelled' AND sale IS NULL)));
CREATE INDEX IF NOT EXISTS quote_date_idx ON quotes(org,store,created_at);
"""
SCHEMA_V7="""
CREATE TABLE IF NOT EXISTS customer_contacts(org TEXT NOT NULL,store TEXT NOT NULL,customer TEXT NOT NULL,phone TEXT NOT NULL,PRIMARY KEY(org,store,customer),FOREIGN KEY(org,store,customer) REFERENCES customers(org,store,id));
CREATE TABLE IF NOT EXISTS credits(org TEXT NOT NULL,store TEXT NOT NULL,sale TEXT NOT NULL,customer TEXT NOT NULL,principal INTEGER NOT NULL CHECK(principal>0),at TEXT NOT NULL,due_on TEXT NOT NULL,PRIMARY KEY(org,store,sale),FOREIGN KEY(org,store,sale) REFERENCES sales(org,store,id),FOREIGN KEY(org,store,customer) REFERENCES customers(org,store,id));
CREATE TABLE IF NOT EXISTS credit_receipts(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,customer TEXT NOT NULL,shift TEXT NOT NULL,operator TEXT NOT NULL,terminal TEXT NOT NULL,at TEXT NOT NULL,method TEXT NOT NULL CHECK(method IN ('dinheiro','pix_manual','debito_manual','credito_manual')),amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(org,store,id),FOREIGN KEY(org,store,customer) REFERENCES customers(org,store,id),FOREIGN KEY(org,store,shift) REFERENCES shifts(org,store,id));
CREATE TABLE IF NOT EXISTS credit_allocations(org TEXT NOT NULL,store TEXT NOT NULL,receipt TEXT NOT NULL,sale TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(org,store,receipt,sale),FOREIGN KEY(org,store,receipt) REFERENCES credit_receipts(org,store,id),FOREIGN KEY(org,store,sale) REFERENCES credits(org,store,sale));
CREATE INDEX IF NOT EXISTS credit_customer ON credits(org,store,customer,at);
CREATE INDEX IF NOT EXISTS credit_receipt_shift ON credit_receipts(org,store,shift);
CREATE INDEX IF NOT EXISTS credit_receipt_date ON credit_receipts(org,store,at,terminal,operator);
CREATE INDEX IF NOT EXISTS credit_alloc_sale ON credit_allocations(org,store,sale);
"""
SCHEMA_V8="""
CREATE TABLE IF NOT EXISTS credit_refund_allocations(org TEXT NOT NULL,store TEXT NOT NULL,return_id TEXT NOT NULL,receipt TEXT NOT NULL,sale TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(org,store,return_id,receipt,sale),FOREIGN KEY(org,store,return_id,sale) REFERENCES returns(org,store,id,sale),FOREIGN KEY(org,store,receipt,sale) REFERENCES credit_allocations(org,store,receipt,sale));
CREATE INDEX IF NOT EXISTS credit_refund_receipt ON credit_refund_allocations(org,store,receipt,sale);
CREATE INDEX IF NOT EXISTS credit_refund_sale ON credit_refund_allocations(org,store,sale);
"""
SCHEMA_V9="""
CREATE TABLE IF NOT EXISTS local_operators(org TEXT NOT NULL,store TEXT NOT NULL,code TEXT NOT NULL,name TEXT NOT NULL,actor TEXT NOT NULL,role TEXT NOT NULL CHECK(role='cashier'),salt BLOB NOT NULL,pin_hash BLOB NOT NULL,active INTEGER NOT NULL CHECK(active IN (0,1)),revision INTEGER NOT NULL CHECK(revision>=1),PRIMARY KEY(org,store,code),UNIQUE(org,store,actor),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE TABLE IF NOT EXISTS operator_events(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,operator_code TEXT NOT NULL,kind TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store,operator_code) REFERENCES local_operators(org,store,code));
"""
SCHEMA_V10="""
CREATE TABLE IF NOT EXISTS local_terminals(org TEXT NOT NULL,store TEXT NOT NULL,code TEXT NOT NULL,name TEXT NOT NULL,pair_hash BLOB NOT NULL,active INTEGER NOT NULL CHECK(active IN (0,1)),revision INTEGER NOT NULL CHECK(revision>=1),PRIMARY KEY(org,store,code));
CREATE TABLE IF NOT EXISTS terminal_events(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,terminal_code TEXT NOT NULL,kind TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store,terminal_code) REFERENCES local_terminals(org,store,code));
"""
SCHEMA_V11="""
CREATE TABLE IF NOT EXISTS opening_credits(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,customer TEXT NOT NULL,principal INTEGER NOT NULL CHECK(principal>0),cutoff TEXT NOT NULL,due_on TEXT,reference TEXT NOT NULL,at TEXT NOT NULL,operator TEXT NOT NULL,terminal TEXT NOT NULL,PRIMARY KEY(org,store,id),UNIQUE(org,store,customer),FOREIGN KEY(org,store,customer) REFERENCES customers(org,store,id));
CREATE TABLE IF NOT EXISTS opening_credit_allocations(org TEXT NOT NULL,store TEXT NOT NULL,receipt TEXT NOT NULL,opening TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(org,store,receipt,opening),FOREIGN KEY(org,store,receipt) REFERENCES credit_receipts(org,store,id),FOREIGN KEY(org,store,opening) REFERENCES opening_credits(org,store,id));
CREATE TABLE IF NOT EXISTS opening_credit_adjustments(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,opening TEXT NOT NULL,delta INTEGER NOT NULL CHECK(delta<>0),reason TEXT NOT NULL,at TEXT NOT NULL,operator TEXT NOT NULL,terminal TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store,opening) REFERENCES opening_credits(org,store,id));
CREATE INDEX IF NOT EXISTS opening_alloc_credit ON opening_credit_allocations(org,store,opening);
CREATE INDEX IF NOT EXISTS opening_adj_credit ON opening_credit_adjustments(org,store,opening);
"""
SCHEMA_V12="""
CREATE TABLE IF NOT EXISTS opening_credit_reversals(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,receipt TEXT NOT NULL,opening TEXT NOT NULL,shift TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),method TEXT NOT NULL CHECK(method IN ('dinheiro','pix_manual','debito_manual','credito_manual')),kind TEXT NOT NULL CHECK(kind IN ('correction','refund')),reason TEXT NOT NULL,at TEXT NOT NULL,actor TEXT NOT NULL,operator TEXT NOT NULL,terminal TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store,receipt,opening) REFERENCES opening_credit_allocations(org,store,receipt,opening),FOREIGN KEY(org,store,shift) REFERENCES shifts(org,store,id));
CREATE INDEX IF NOT EXISTS opening_reversal_orig ON opening_credit_reversals(org,store,opening,receipt);
CREATE INDEX IF NOT EXISTS opening_reversal_shift ON opening_credit_reversals(org,store,shift);
CREATE INDEX IF NOT EXISTS opening_reversal_date ON opening_credit_reversals(org,store,at,terminal,operator);
"""
SCHEMA_V13="""
CREATE TABLE IF NOT EXISTS purchase_lots(org TEXT NOT NULL,store TEXT NOT NULL,purchase TEXT NOT NULL,line INTEGER NOT NULL,lot_seq INTEGER NOT NULL,code TEXT NOT NULL,expiry TEXT NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),PRIMARY KEY(org,store,purchase,line,lot_seq),UNIQUE(org,store,purchase,line,code,expiry),FOREIGN KEY(org,store,purchase,line) REFERENCES purchase_items(org,store,purchase,line));
CREATE INDEX IF NOT EXISTS purchase_lot_expiry ON purchase_lots(org,store,expiry);
"""
SCHEMA_V14="""
CREATE TABLE IF NOT EXISTS lot_checks(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,product TEXT NOT NULL,expected INTEGER NOT NULL,stock_version INTEGER NOT NULL,product_revision INTEGER NOT NULL,unidentified INTEGER NOT NULL CHECK(unidentified>=0),total INTEGER NOT NULL CHECK(total>=0),applied INTEGER NOT NULL CHECK(applied IN (0,1)),reason TEXT NOT NULL,at TEXT NOT NULL,operator TEXT NOT NULL,terminal TEXT NOT NULL,PRIMARY KEY(org,store,id),FOREIGN KEY(org,store,product) REFERENCES products(org,store,id));
CREATE TABLE IF NOT EXISTS lot_check_items(org TEXT NOT NULL,store TEXT NOT NULL,check_id TEXT NOT NULL,line INTEGER NOT NULL,code TEXT NOT NULL,expiry TEXT NOT NULL,qty INTEGER NOT NULL CHECK(qty>=0),PRIMARY KEY(org,store,check_id,line),UNIQUE(org,store,check_id,code),FOREIGN KEY(org,store,check_id) REFERENCES lot_checks(org,store,id));
CREATE INDEX IF NOT EXISTS lot_check_product ON lot_checks(org,store,product,at);
"""
SCHEMA_V15="""
CREATE TABLE IF NOT EXISTS sale_lot_allocations(org TEXT NOT NULL,store TEXT NOT NULL,sale TEXT NOT NULL,line INTEGER NOT NULL,lot_seq INTEGER NOT NULL,code TEXT NOT NULL,expiry TEXT NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),baseline TEXT NOT NULL,PRIMARY KEY(org,store,sale,line,lot_seq),FOREIGN KEY(org,store,sale,line) REFERENCES sale_items(org,store,sale,line),FOREIGN KEY(org,store,baseline) REFERENCES lot_checks(org,store,id));
CREATE INDEX IF NOT EXISTS sale_lot_lookup ON sale_lot_allocations(org,store,sale,line);
"""
SCHEMA_V16="""
CREATE TABLE IF NOT EXISTS return_lot_allocations(org TEXT NOT NULL,store TEXT NOT NULL,return_id TEXT NOT NULL,sale TEXT NOT NULL,line INTEGER NOT NULL,lot_seq INTEGER NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),PRIMARY KEY(org,store,return_id,line,lot_seq),FOREIGN KEY(org,store,return_id,line) REFERENCES return_items(org,store,return_id,line),FOREIGN KEY(org,store,sale,line,lot_seq) REFERENCES sale_lot_allocations(org,store,sale,line,lot_seq));
CREATE INDEX IF NOT EXISTS return_lot_original ON return_lot_allocations(org,store,sale,line,lot_seq);
"""
SCHEMA_V17="""
CREATE TABLE IF NOT EXISTS auto_material_settings(org TEXT NOT NULL,store TEXT NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),revision INTEGER NOT NULL CHECK(revision>0),PRIMARY KEY(org,store),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE TABLE IF NOT EXISTS auto_material_batches(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,source_key TEXT NOT NULL,packet_hash TEXT NOT NULL,order_code TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(org,store,id),UNIQUE(org,store,source_key),UNIQUE(org,store,order_code),FOREIGN KEY(org,store) REFERENCES stores(org,id));
CREATE TABLE IF NOT EXISTS auto_material_items(org TEXT NOT NULL,store TEXT NOT NULL,batch TEXT NOT NULL,product TEXT NOT NULL,sku TEXT NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),price INTEGER NOT NULL,reference_id TEXT NOT NULL,PRIMARY KEY(org,store,batch,product),FOREIGN KEY(org,store,batch) REFERENCES auto_material_batches(org,store,id),FOREIGN KEY(org,store,product) REFERENCES products(org,store,id));
CREATE INDEX IF NOT EXISTS auto_material_product ON auto_material_items(org,store,product);
CREATE TABLE IF NOT EXISTS auto_material_closures(org TEXT NOT NULL,store TEXT NOT NULL,batch TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('released','consumed')),actor TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(org,store,batch),UNIQUE(org,store,id),FOREIGN KEY(org,store,batch) REFERENCES auto_material_batches(org,store,id));
"""
SCHEMA_V18 = """
CREATE TABLE IF NOT EXISTS auto_financial_receipts(org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,source_key TEXT NOT NULL,intake TEXT NOT NULL,order_code TEXT NOT NULL,packet_hash TEXT NOT NULL,packet TEXT NOT NULL,batch TEXT,shift TEXT NOT NULL,terminal TEXT NOT NULL,operator TEXT NOT NULL,at TEXT NOT NULL,total INTEGER NOT NULL CHECK(total>0),payments TEXT NOT NULL,cash_received INTEGER NOT NULL CHECK(cash_received>=0),PRIMARY KEY(org,store,id),UNIQUE(org,store,source_key),UNIQUE(org,store,intake),UNIQUE(org,store,order_code),UNIQUE(org,store,batch),FOREIGN KEY(org,store,batch) REFERENCES auto_material_batches(org,store,id),FOREIGN KEY(org,store,shift) REFERENCES shifts(org,store,id));
CREATE TABLE IF NOT EXISTS auto_financial_reversals(org TEXT NOT NULL,store TEXT NOT NULL,receipt TEXT NOT NULL,id TEXT NOT NULL,shift TEXT NOT NULL,terminal TEXT NOT NULL,operator TEXT NOT NULL,at TEXT NOT NULL,reason TEXT NOT NULL,PRIMARY KEY(org,store,receipt),UNIQUE(org,store,id),FOREIGN KEY(org,store,receipt) REFERENCES auto_financial_receipts(org,store,id),FOREIGN KEY(org,store,shift) REFERENCES shifts(org,store,id));
CREATE INDEX IF NOT EXISTS auto_financial_shift ON auto_financial_receipts(org,store,shift,at);
CREATE INDEX IF NOT EXISTS auto_financial_reversal_shift ON auto_financial_reversals(org,store,shift,at);
"""
def terminal_code(v):
    require(isinstance(v,str) and bool(re.fullmatch(r'[A-Z0-9_-]{3,24}',v)),'Código de terminal inválido. Use 3 a 24 letras maiúsculas, números, hífen ou sublinhado.')
    return v
def pair_hash(secret):
    require(isinstance(secret,str) and bool(re.fullmatch(r'AP1-[A-Za-z0-9_-]{32}',secret)),'Chave de pareamento inválida.')
    return hashlib.sha256(('anna.gc.pair.v1:'+secret).encode()).digest()
def operator_code(v):
    require(isinstance(v,str) and bool(re.fullmatch(r'[a-z0-9_-]{3,24}',v)),'Código de operador inválido. Use 3 a 24 letras minúsculas, números, hífen ou sublinhado.')
    return v
def pin_hash(pin,salt):
    require(isinstance(pin,str) and bool(re.fullmatch(r'[0-9]{6,12}',pin)),'PIN deve conter de 6 a 12 dígitos.')
    return hashlib.scrypt(pin.encode('ascii'),salt=salt,n=16384,r=8,p=1,dklen=32,maxmem=32*1024*1024)
def local_today():
    return datetime.now(timezone(timedelta(hours=-3))).date()
def day_range(start,end):
    try:
        a=date.fromisoformat(start);b=date.fromisoformat(end)
    except (ValueError,TypeError):raise RuleError('Informe datas no formato válido.')
    require(a.isoformat()==start and b.isoformat()==end and 0<=(b-a).days<=30,'Escolha período de até 31 dias.')
    # Pilot operates in Brasília UTC−03; convert boundaries to UTC consistently.
    tz=timezone(timedelta(hours=-3))
    return (datetime.combine(a,datetime.min.time(),tz).astimezone(timezone.utc).isoformat(timespec='milliseconds'),datetime.combine(b+timedelta(days=1),datetime.min.time(),tz).astimezone(timezone.utc).isoformat(timespec='milliseconds'))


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
                c.executescript('BEGIN IMMEDIATE;'+SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8+SCHEMA_V9+SCHEMA_V10+SCHEMA_V11+SCHEMA_V12+SCHEMA_V13+SCHEMA_V14+SCHEMA_V15+SCHEMA_V16+SCHEMA_V17+SCHEMA_V18+"INSERT INTO meta VALUES('format','anna-gc-pilot-v18');COMMIT;")
            else:
                try: marker=c.execute("SELECT value FROM meta WHERE key='format'").fetchone()
                except sqlite3.Error: raise RuleError('Banco não pertence ao piloto AnnA; não foi alterado.')
                require(marker and marker[0] in ('anna-gc-pilot-v1','anna-gc-pilot-v2','anna-gc-pilot-v3','anna-gc-pilot-v4','anna-gc-pilot-v5','anna-gc-pilot-v6','anna-gc-pilot-v7','anna-gc-pilot-v8','anna-gc-pilot-v9','anna-gc-pilot-v10','anna-gc-pilot-v11','anna-gc-pilot-v12','anna-gc-pilot-v13','anna-gc-pilot-v14','anna-gc-pilot-v15','anna-gc-pilot-v16','anna-gc-pilot-v17','anna-gc-pilot-v18'),'Banco incompatível; não foi alterado.')
                if marker[0]!='anna-gc-pilot-v18':
                    # SQLite backup API captures WAL-consistent snapshot. Unique name prevents overwriting prior backups.
                    path=Path(self.path);backup=path.with_name(path.name+('.pre-v020-' if marker[0]=='anna-gc-pilot-v1' else '.pre-v024-' if marker[0]=='anna-gc-pilot-v2' else '.pre-v025-' if marker[0]=='anna-gc-pilot-v3' else '.pre-v026-' if marker[0]=='anna-gc-pilot-v4' else '.pre-v028-' if marker[0]=='anna-gc-pilot-v5' else '.pre-v029-' if marker[0]=='anna-gc-pilot-v6' else '.pre-v0210-' if marker[0]=='anna-gc-pilot-v7' else '.pre-v0212-' if marker[0]=='anna-gc-pilot-v8' else '.pre-v0213-' if marker[0]=='anna-gc-pilot-v9' else '.pre-v0224-' if marker[0]=='anna-gc-pilot-v10' else '.pre-v0225-' if marker[0]=='anna-gc-pilot-v11' else '.pre-v0226-' if marker[0]=='anna-gc-pilot-v12' else '.pre-v0227-' if marker[0]=='anna-gc-pilot-v13' else '.pre-v0228-' if marker[0]=='anna-gc-pilot-v14' else '.pre-v0254-' if marker[0]=='anna-gc-pilot-v17' else '.pre-v0253-' if marker[0]=='anna-gc-pilot-v16' else '.pre-v0229-')+new_id()+'.sqlite')
                    tmp=backup.with_suffix('.tmp')
                    try:
                        target=sqlite3.connect(tmp)
                        try:
                            c.backup(target)
                            require(target.execute('PRAGMA integrity_check').fetchone()[0]=='ok','Cópia anterior à atualização inválida.')
                        finally:target.close()
                        os.replace(tmp,backup)
                        c.executescript('BEGIN IMMEDIATE;'+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8+SCHEMA_V9+SCHEMA_V10+SCHEMA_V11+SCHEMA_V12+SCHEMA_V13+SCHEMA_V14+SCHEMA_V15+SCHEMA_V16+SCHEMA_V17+SCHEMA_V18+"UPDATE meta SET value='anna-gc-pilot-v18' WHERE key='format';COMMIT;")
                    except Exception:
                        if c.in_transaction:c.rollback()
                        if tmp.exists():tmp.unlink()
                        raise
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
    def _schema_signature(self,c):
        return [tuple(x) for x in c.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")]
    def _inspect_backup(self,path,compare_active=True):
        # Only inspect inert, read-only SQLite and reject unknown schema before selecting data.
        try:
            with closing(sqlite3.connect(':memory:')) as expected:
                expected.executescript(SCHEMA+SCHEMA_V2+SCHEMA_V3+SCHEMA_V5+SCHEMA_V6+SCHEMA_V7+SCHEMA_V8)
                signature8=self._schema_signature(expected)
                expected.executescript(SCHEMA_V9);signature9=self._schema_signature(expected)
                expected.executescript(SCHEMA_V10);signature10=self._schema_signature(expected)
                expected.executescript(SCHEMA_V11);signature11=self._schema_signature(expected)
                expected.executescript(SCHEMA_V12);signature12=self._schema_signature(expected)
                expected.executescript(SCHEMA_V13);signature13=self._schema_signature(expected)
                expected.executescript(SCHEMA_V14);signature14=self._schema_signature(expected)
                expected.executescript(SCHEMA_V15);signature15=self._schema_signature(expected)
                expected.executescript(SCHEMA_V16);signature16=self._schema_signature(expected)
                expected.executescript(SCHEMA_V17);signature17=self._schema_signature(expected)
                expected.executescript(SCHEMA_V18);signature18=self._schema_signature(expected)
            c=sqlite3.connect(Path(path).resolve().as_uri()+'?mode=ro&immutable=1',uri=True)
            try:
                c.execute('PRAGMA trusted_schema=OFF');c.execute('PRAGMA query_only=ON')
                marker=c.execute("SELECT value FROM meta WHERE key='format'").fetchone()
                require(marker in (('anna-gc-pilot-v8',),('anna-gc-pilot-v9',),('anna-gc-pilot-v10',),('anna-gc-pilot-v11',),('anna-gc-pilot-v12',),('anna-gc-pilot-v13',),('anna-gc-pilot-v14',),('anna-gc-pilot-v15',),('anna-gc-pilot-v16',),('anna-gc-pilot-v17',),('anna-gc-pilot-v18',)),'Versão da cópia incompatível.')
                require(self._schema_signature(c)==(signature8 if marker[0]=='anna-gc-pilot-v8' else signature9 if marker[0]=='anna-gc-pilot-v9' else signature10 if marker[0]=='anna-gc-pilot-v10' else signature11 if marker[0]=='anna-gc-pilot-v11' else signature12 if marker[0]=='anna-gc-pilot-v12' else signature13 if marker[0]=='anna-gc-pilot-v13' else signature14 if marker[0]=='anna-gc-pilot-v14' else signature15 if marker[0]=='anna-gc-pilot-v15' else signature16 if marker[0]=='anna-gc-pilot-v16' else signature17 if marker[0]=='anna-gc-pilot-v17' else signature18),'Cópia com estrutura incompatível. Nenhum banco ativo foi alterado.')
                instance=c.execute("SELECT value FROM meta WHERE key='instance'").fetchone()
                require(instance and isinstance(instance[0],str) and 1<=len(instance[0])<=128,'Identificação da cópia inválida.')
                require(c.execute('SELECT 1 FROM stores WHERE org=? AND id=?',self.scope).fetchone(),'A cópia não contém esta loja.')
                require(c.execute('PRAGMA integrity_check(1)').fetchone()==('ok',),'Cópia SQLite inconsistente.')
                require(c.execute('PRAGMA foreign_key_check').fetchone() is None,'Cópia com registros relacionados inconsistentes.')
                counts={name:c.execute('SELECT count(*) FROM '+name).fetchone()[0] for name in ('stores','products','sales','purchases','returns','quotes','customers','credits','credit_receipts','stock_counts')}
                if marker[0] in ('anna-gc-pilot-v11','anna-gc-pilot-v12','anna-gc-pilot-v13','anna-gc-pilot-v14','anna-gc-pilot-v15','anna-gc-pilot-v16','anna-gc-pilot-v17','anna-gc-pilot-v18'):counts['opening_credits']=c.execute('SELECT count(*) FROM opening_credits').fetchone()[0]
                if marker[0] in ('anna-gc-pilot-v12','anna-gc-pilot-v13','anna-gc-pilot-v14','anna-gc-pilot-v15','anna-gc-pilot-v16','anna-gc-pilot-v17','anna-gc-pilot-v18'):counts['opening_credit_reversals']=c.execute('SELECT count(*) FROM opening_credit_reversals').fetchone()[0]
                if marker[0] in ('anna-gc-pilot-v13','anna-gc-pilot-v14','anna-gc-pilot-v15','anna-gc-pilot-v16','anna-gc-pilot-v17','anna-gc-pilot-v18'):counts['purchase_lots']=c.execute('SELECT count(*) FROM purchase_lots').fetchone()[0]
                if marker[0] in ('anna-gc-pilot-v14','anna-gc-pilot-v15','anna-gc-pilot-v16','anna-gc-pilot-v17','anna-gc-pilot-v18'):counts['lot_checks']=c.execute('SELECT count(*) FROM lot_checks').fetchone()[0]
                if marker[0] in ('anna-gc-pilot-v15','anna-gc-pilot-v16','anna-gc-pilot-v17','anna-gc-pilot-v18'):counts['sale_lot_allocations']=c.execute('SELECT count(*) FROM sale_lot_allocations').fetchone()[0]
                if marker[0] in ('anna-gc-pilot-v16','anna-gc-pilot-v17','anna-gc-pilot-v18'):counts['return_lot_allocations']=c.execute('SELECT count(*) FROM return_lot_allocations').fetchone()[0]
                if marker[0] in ('anna-gc-pilot-v17','anna-gc-pilot-v18'):counts['auto_material_batches']=c.execute('SELECT count(*) FROM auto_material_batches').fetchone()[0];counts['auto_material_closures']=c.execute('SELECT count(*) FROM auto_material_closures').fetchone()[0]
                if marker[0]=='anna-gc-pilot-v18':counts['auto_financial_receipts']=c.execute('SELECT count(*) FROM auto_financial_receipts').fetchone()[0];counts['auto_financial_reversals']=c.execute('SELECT count(*) FROM auto_financial_reversals').fetchone()[0]
                return {'counts':counts,'format':marker[0],'sameInstance':instance[0]==self.state()['instance'] if compare_active else None,'integrity':'ok'}
            finally:c.close()
        except sqlite3.Error:raise RuleError('Arquivo SQLite incompatível ou danificado. Nenhum banco ativo foi alterado.')
    def pending_recovery(self):
        # Inspect only an existing path. A marked recovered copy cannot be started as an ordinary server.
        if not Path(self.path).is_file():return False
        try:
            with closing(sqlite3.connect(Path(self.path).resolve().as_uri()+'?mode=ro',uri=True)) as c:
                return bool(c.execute("SELECT 1 FROM meta WHERE key='recovery_pending' AND value='1'").fetchone())
        except sqlite3.Error:return False
    def backup_snapshot(self):
        # SQLite backup API includes committed WAL records; no raw live .sqlite copying.
        with tempfile.TemporaryDirectory(prefix='anna-gc-snapshot-') as folder:
            path=Path(folder)/'snapshot.sqlite'
            with self.connect() as source:
                target=sqlite3.connect(path)
                try:
                    source.backup(target)
                    target.execute('PRAGMA journal_mode=DELETE')
                finally:target.close()
            require(0<path.stat().st_size<=MAX_BACKUP_BYTES,'Cópia acima do limite de 64 MB. Use procedimento de backup local assistido.')
            self._inspect_backup(path)
            return path.read_bytes()
    def recovery_copy(self,raw):
        require(isinstance(raw,bytes) and 100<=len(raw)<=MAX_BACKUP_BYTES and raw.startswith(b'SQLite format 3\x00'),'Arquivo de recuperação inválido.')
        folder=Path(self.path).resolve().parent/'recovery'
        folder.mkdir(mode=0o700,parents=True,exist_ok=True)
        tmp=None
        try:
            with tempfile.NamedTemporaryFile(dir=folder,prefix='.anna-recovery-',suffix='.tmp',delete=False) as file:
                tmp=Path(file.name);file.write(raw);file.flush();os.fsync(file.fileno())
            data=self._inspect_backup(tmp)
            dest=folder/('AnnA-recovery-'+new_id()+'.sqlite')
            require(not dest.exists(),'Identificador de recuperação já existe.')
            os.replace(tmp,dest)
            return {**data,'file':dest.name,'directory':'recovery','activeDatabaseChanged':False}
        finally:
            if tmp and tmp.exists():tmp.unlink()
    def operators(self):
        with self.connect() as c:
            return [dict(x) for x in c.execute('SELECT code,name,actor,role,active,revision FROM local_operators WHERE org=? AND store=? ORDER BY name,code',self.scope)]
    def operator_status(self,code):
        with self.connect() as c:
            return as_dict(c.execute('SELECT code,name,actor,role,active,revision FROM local_operators WHERE org=? AND store=? AND code=?',(*self.scope,operator_code(code))).fetchone())
    def operator_login(self,code,pin):
        code=operator_code(code)
        with self.connect() as c:
            row=c.execute('SELECT * FROM local_operators WHERE org=? AND store=? AND code=?',(*self.scope,code)).fetchone()
        # Unknown or disabled accounts use the same expensive derivation and generic rejection.
        salt=row['salt'] if row else b'\x00'*16
        digest=pin_hash(pin,salt)
        valid=hmac.compare_digest(digest,row['pin_hash'] if row else b'\x00'*32)
        require(row and row['active'] and valid,'Código ou PIN inválido.')
        return {k:row[k] for k in ('code','name','actor','role','revision')}
    def operator_create(self,d):
        code=operator_code(d.get('code'));name=txt(d.get('name'),'Nome',80)
        salt=secrets.token_bytes(16);digest=pin_hash(d.get('pin'),salt);actor='pdv-user-'+code
        with self.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            try:
                require(not c.execute('SELECT 1 FROM local_operators WHERE org=? AND store=? AND code=?',(*self.scope,code)).fetchone(),'Código de operador já cadastrado.')
                require(actor!=self.operator,'Código reservado.')
                c.execute('INSERT INTO local_operators VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,code,name,actor,'cashier',salt,digest,1,1))
                c.execute('INSERT INTO operator_events VALUES(?,?,?,?,?,?,?)',(*self.scope,new_id(),code,'created',self.operator,now()))
                c.commit()
            except: c.rollback();raise
        return self.operator_status(code)
    def operator_update(self,d):
        code=operator_code(d.get('code'));action=d.get('action')
        require(action in ('disable','enable','reset-pin'),'Ação inválida.')
        with self.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            try:
                row=c.execute('SELECT * FROM local_operators WHERE org=? AND store=? AND code=?',(*self.scope,code)).fetchone()
                require(row and integer(d.get('revision'),1)==row['revision'],'Cadastro alterado. Recarregue a lista.')
                require(not c.execute('SELECT 1 FROM shifts WHERE org=? AND store=? AND operator=? AND closed_at IS NULL',(*self.scope,row['actor'])).fetchone(),'Encerre o turno deste operador antes de alterar seu acesso.')
                if action=='reset-pin':
                    salt=secrets.token_bytes(16);digest=pin_hash(d.get('pin'),salt)
                    c.execute('UPDATE local_operators SET salt=?,pin_hash=?,revision=revision+1 WHERE org=? AND store=? AND code=?',(salt,digest,*self.scope,code))
                else:
                    active=int(action=='enable');require(active!=row['active'],'Operador já está neste estado.')
                    c.execute('UPDATE local_operators SET active=?,revision=revision+1 WHERE org=? AND store=? AND code=?',(active,*self.scope,code))
                c.execute('INSERT INTO operator_events VALUES(?,?,?,?,?,?,?)',(*self.scope,new_id(),code,action,self.operator,now()))
                c.commit()
            except: c.rollback();raise
        return self.operator_status(code)
    def terminals(self):
        with self.connect() as c:
            return [dict(x) for x in c.execute("""SELECT t.code,t.name,t.active,t.revision,
              (SELECT s.operator FROM shifts s WHERE s.org=t.org AND s.store=t.store AND s.terminal=t.code AND s.closed_at IS NULL) occupied
              FROM local_terminals t WHERE t.org=? AND t.store=? ORDER BY t.code""",self.scope)]
    def terminal_status(self,code):
        with self.connect() as c:
            return as_dict(c.execute('SELECT code,name,active,revision FROM local_terminals WHERE org=? AND store=? AND code=?',(*self.scope,terminal_code(code))).fetchone())
    def terminal_pair(self,code,secret):
        code=terminal_code(code);digest=pair_hash(secret)
        with self.connect() as c:
            row=c.execute('SELECT code,name,active,revision,pair_hash FROM local_terminals WHERE org=? AND store=? AND code=?',(*self.scope,code)).fetchone()
        valid=hmac.compare_digest(digest,row['pair_hash'] if row else b'\x00'*32)
        require(row and row['active'] and valid,'Terminal ou chave inválidos.')
        return {k:row[k] for k in ('code','name','revision')}
    def terminal_create(self,d):
        code=terminal_code(d.get('code'));name=txt(d.get('name'),'Nome',80)
        secret='AP1-'+secrets.token_urlsafe(24);digest=pair_hash(secret)
        with self.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            try:
                require(not c.execute('SELECT 1 FROM local_terminals WHERE org=? AND store=? AND code=?',(*self.scope,code)).fetchone(),'Código de terminal já cadastrado.')
                c.execute('INSERT INTO local_terminals VALUES(?,?,?,?,?,?,?)',(*self.scope,code,name,digest,1,1))
                c.execute('INSERT INTO terminal_events VALUES(?,?,?,?,?,?,?)',(*self.scope,new_id(),code,'created',self.operator,now()))
                c.commit()
            except:c.rollback();raise
        return {**self.terminal_status(code),'pairingKey':secret}
    def terminal_update(self,d):
        code=terminal_code(d.get('code'));action=d.get('action')
        require(action in ('disable','enable','rotate-key'),'Ação inválida.');secret=None
        with self.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            try:
                row=c.execute('SELECT * FROM local_terminals WHERE org=? AND store=? AND code=?',(*self.scope,code)).fetchone()
                require(row and integer(d.get('revision'),1)==row['revision'],'Cadastro alterado. Recarregue a lista.')
                require(not c.execute('SELECT 1 FROM shifts WHERE org=? AND store=? AND terminal=? AND closed_at IS NULL',(*self.scope,code)).fetchone(),'Encerre o turno deste PDV antes de alterar seu pareamento.')
                if action=='rotate-key':
                    secret='AP1-'+secrets.token_urlsafe(24)
                    c.execute('UPDATE local_terminals SET pair_hash=?,revision=revision+1 WHERE org=? AND store=? AND code=?',(pair_hash(secret),*self.scope,code))
                else:
                    active=int(action=='enable');require(active!=row['active'],'Terminal já está neste estado.')
                    c.execute('UPDATE local_terminals SET active=?,revision=revision+1 WHERE org=? AND store=? AND code=?',(active,*self.scope,code))
                c.execute('INSERT INTO terminal_events VALUES(?,?,?,?,?,?,?)',(*self.scope,new_id(),code,action,self.operator,now()))
                c.commit()
            except:c.rollback();raise
        result=self.terminal_status(code)
        if secret:result['pairingKey']=secret
        return result
    def operator_open_elsewhere(self,actor,terminal):
        with self.connect() as c:
            return bool(c.execute('SELECT 1 FROM shifts WHERE org=? AND store=? AND operator=? AND terminal<>? AND closed_at IS NULL',(*self.scope,ident(actor),ident(terminal))).fetchone())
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
    def replay_confirmed(self,kind,rid,data):
        rid=request_id(rid)
        digest=hashlib.sha256(canonical({'kind':kind,'data':data,'terminal':self.terminal,'operator':self.operator}).encode()).hexdigest()
        with self.connect() as c:
            prior=c.execute('SELECT kind,hash,response FROM commands WHERE org=? AND store=? AND id=?',(*self.scope,rid)).fetchone()
            if not prior:return None
            require(prior['kind']==kind and hmac.compare_digest(prior['hash'],digest),'Identificador já utilizado com outros dados. Não repita a operação.')
            return json.loads(prior['response'])
    def unit_key(self,pid):
        return 'product-unit:'+':'.join((*self.scope,pid))
    def product_unit(self,c,pid):
        r=c.execute('SELECT value FROM meta WHERE key=?',(self.unit_key(pid),)).fetchone()
        return r[0] if r else 'un'
    def product(self,c,pid):
        r=c.execute("SELECT p.*,COALESCE(u.value,'un') unit FROM products p LEFT JOIN meta u ON u.key='product-unit:'||p.org||':'||p.store||':'||p.id WHERE p.org=? AND p.store=? AND p.id=?",(*self.scope,ident(pid))).fetchone()
        require(r and r['active'],'Produto indisponível nesta loja.')
        return r
    def stock(self,c,pid):
        return c.execute('SELECT COALESCE(sum(delta),0) FROM movements WHERE org=? AND store=? AND product=?',(*self.scope,pid)).fetchone()[0]
    def catalog(self,q=''):
        q=str(q).strip()[:100]
        with self.connect() as c:
            rows=c.execute("SELECT p.id,p.sku,p.name,p.cost,p.price,p.revision,COALESCE(u.value,'un') unit,COALESCE((SELECT sum(delta) FROM movements m WHERE m.org=p.org AND m.store=p.store AND m.product=p.id),0) stock FROM products p LEFT JOIN meta u ON u.key='product-unit:'||p.org||':'||p.store||':'||p.id WHERE org=? AND store=? AND active=1 AND (sku LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\') ORDER BY CASE WHEN sku=? THEN 0 ELSE 1 END,name LIMIT 60",(*self.scope,*(['%'+q.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')+'%']*2),q)).fetchall()
            result=[dict(r) for r in rows]
            if self._auto_config(c)['enabled']:
                for r in result:r['reserved']=self._auto_reserved(c,r['id']);r['available']=r['stock']-r['reserved']
            if c.execute("SELECT 1 FROM sqlite_master WHERE name='lot_checks'").fetchone():
                for r in result:r['lotTracked']=bool(c.execute('SELECT 1 FROM lot_checks WHERE org=? AND store=? AND product=? LIMIT 1',(*self.scope,r['id'])).fetchone())
            return result
    def _fiscal_profile(self,c,p):
        key='fiscal-profile:'+':'.join((*self.scope,p['id']))
        raw=c.execute('SELECT value FROM meta WHERE key=?',(key,)).fetchone()
        identity={'name':p['name'],'sku':p['sku'],'unit':p['unit']}
        profile=json.loads(raw[0]) if raw else {'revision':0,'ncm':'','cest':'','gtin':'','origin':'','identity':identity,'updatedAt':None}
        stale=profile['identity']!=identity
        return {**profile,'product':p['id'],'stale':stale,'status':'informado' if profile['ncm'] and profile['origin'] and not stale else 'pendente','fiscalValidated':False,'canIssue':False}
    def fiscal_profile(self,pid):
        with self.connect() as c:return self._fiscal_profile(c,self.product(c,pid))
    def fiscal_overview(self,q='',status='all'):
        require(status in ('all','pendente','informado','revisao'),'Filtro fiscal inválido.')
        q=str(q).strip().casefold()[:120];counts={'total':0,'pendente':0,'informado':0,'revisao':0};rows=[];matches=0
        with self.connect() as c:
            c.execute('BEGIN')
            for p in c.execute("""SELECT p.id,p.sku,p.name,COALESCE(u.value,'un') unit,f.value fiscal
                  FROM products p LEFT JOIN meta u ON u.key='product-unit:'||p.org||':'||p.store||':'||p.id
                  LEFT JOIN meta f ON f.key='fiscal-profile:'||p.org||':'||p.store||':'||p.id
                  WHERE p.org=? AND p.store=? AND p.active=1 ORDER BY p.name,p.id""",self.scope):
                identity={'name':p['name'],'sku':p['sku'],'unit':p['unit']};entry=None
                if p['fiscal']:
                    try:entry=json.loads(p['fiscal'])
                    except (ValueError,TypeError):entry=None
                if not isinstance(entry,dict):entry={}
                ncm,origin=entry.get('ncm',''),entry.get('origin','')
                stale=bool(entry) and entry.get('identity')!=identity
                state='revisao' if stale else 'informado' if isinstance(ncm,str) and re.fullmatch(r'[0-9]{8}',ncm) and isinstance(origin,str) and re.fullmatch(r'[0-8]',origin) else 'pendente'
                counts['total']+=1;counts[state]+=1
                if (status=='all' or status==state) and (not q or q in (p['sku']+' '+p['name']).casefold()):
                    matches+=1
                    if len(rows)<200:rows.append({'id':p['id'],'sku':p['sku'],'name':p['name'],'status':state,'fiscalValidated':False})
        return {'counts':counts,'rows':rows,'matched':matches,'truncated':matches>200,'fiscalValidated':False,'canIssue':False}
    def save_fiscal_profile(self,rid,d):
        def op(c,rid,d):
            require(set(d)=={'product','revision','ncm','cest','gtin','origin'},'Dados da preparação fiscal inválidos.')
            p=self.product(c,d['product']);old=self._fiscal_profile(c,p)
            require(integer(d['revision'],0)==old['revision'],'Dados fiscais alterados. Atualize antes de salvar.')
            ncm,cest,gtin,origin=(d[k] for k in ('ncm','cest','gtin','origin'))
            require(all(isinstance(x,str) for x in (ncm,cest,gtin,origin)),'Informe códigos como texto.')
            require(not ncm or bool(re.fullmatch(r'[0-9]{8}',ncm)),'NCM deve ter 8 dígitos ou ficar em branco.')
            require(not cest or bool(re.fullmatch(r'[0-9]{7}',cest)),'CEST deve ter 7 dígitos ou ficar em branco.')
            require(not origin or bool(re.fullmatch(r'[0-8]',origin)),'Origem deve ser código de 0 a 8 ou ficar em branco.')
            if gtin:
                require(bool(re.fullmatch(r'[0-9]{8}|[0-9]{12}|[0-9]{13}|[0-9]{14}',gtin)),'GTIN deve ter 8, 12, 13 ou 14 dígitos.')
                require((10-sum(int(x)*(3 if i%2==0 else 1) for i,x in enumerate(reversed(gtin[:-1])))%10)%10==int(gtin[-1]),'Dígito verificador do GTIN divergente.')
            profile={'revision':old['revision']+1,'ncm':ncm,'cest':cest,'gtin':gtin,'origin':origin,'identity':{'name':p['name'],'sku':p['sku'],'unit':p['unit']},'updatedAt':now()}
            c.execute('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',('fiscal-profile:'+':'.join((*self.scope,p['id'])),canonical(profile)))
            return self._fiscal_profile(c,p)
        return self.command('fiscal-profile',rid,d,op)
    def save_product(self,rid,d):
        def op(c,rid,d):
            sku=txt(d.get('sku'),'Código',64);name=txt(d.get('name'),'Nome');cost=integer(d.get('cost'));price=integer(d.get('price'))
            mode=d.get('pricingMode','manual')
            require(mode in ('manual','markup','margin'),'Modo de preço inválido.')
            if mode!='manual':
                require(price==price_by_percent(cost,integer(d.get('percentBps'),0,100000),mode),'Preço calculado divergente. Revise a margem.')
            pid=d.get('id')
            unit=d.get('unit','un')
            if pid:
                p=self.product(c,pid);require(integer(d.get('revision'),1)==p['revision'],'Cadastro alterado; atualize a tela.')
                unit=d.get('unit',p['unit'])
                require(unit in ('un','kg'),'Unidade de venda inválida.')
                if unit!=p['unit']:
                    moved=c.execute('SELECT 1 FROM movements WHERE org=? AND store=? AND product=? LIMIT 1',(*self.scope,pid)).fetchone()
                    counted=c.execute('SELECT 1 FROM stock_counts WHERE org=? AND store=? AND product=? LIMIT 1',(*self.scope,pid)).fetchone()
                    require(not moved and not counted,'Produto com histórico: cadastre outro código para mudar a unidade de venda.')
                rev=p['revision']+1
                c.execute('UPDATE products SET sku=?,name=?,cost=?,price=?,revision=? WHERE org=? AND store=? AND id=?',(sku,name,cost,price,rev,*self.scope,pid))
            else:
                require(unit in ('un','kg'),'Unidade de venda inválida.');pid=new_id();rev=1;c.execute('INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)',(*self.scope,pid,sku,name,cost,price,rev))
            c.execute('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',(self.unit_key(pid),unit))
            c.execute('INSERT INTO price_history VALUES(?,?,?,?,?,?,?)',(*self.scope,pid,rev,cost,price,now()))
            return {'id':pid,'revision':rev,'sku':sku,'name':name,'cost':cost,'price':price,'unit':unit}
        try:return self.command('product',rid,d,op)
        except sqlite3.IntegrityError: raise RuleError('Código já cadastrado ou dados incompatíveis.')
    def adjust(self,rid,d):
        def op(c,rid,d):
            p=self.product(c,d.get('id'));delta=integer(d.get('delta'),-MAX_QTY,MAX_QTY);require(delta!=0,'Movimento não pode ser zero.');reason=txt(d.get('reason'),'Motivo')
            c.execute('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,p['id'],delta,'adjustment',rid,1,reason,now()))
            return {'id':p['id'],'delta':delta,'stock':self.stock(c,p['id'])}
        return self.command('adjustment',rid,d,op)
    def stock_snapshot(self,pid):
        with self.connect() as c:
            c.execute('BEGIN')
            p=self.product(c,pid)
            s=c.execute('SELECT COALESCE(sum(delta),0) stock,count(*) stock_version FROM movements WHERE org=? AND store=? AND product=?',(*self.scope,pid)).fetchone()
            return {'id':p['id'],'sku':p['sku'],'name':p['name'],'stock':s['stock'],'stockVersion':s['stock_version'],'revision':p['revision'],'unit':p['unit']}
    def count_stock(self,rid,d):
        def op(c,rid,d):
            p=self.product(c,d.get('id'))
            # Check the ledger version as well as the balance, even when intervening movements net to zero.
            state=c.execute('SELECT COALESCE(sum(delta),0) stock,count(*) stock_version FROM movements WHERE org=? AND store=? AND product=?',(*self.scope,p['id'])).fetchone()
            expected=integer(d.get('expected'),-9_000_000_000_000,9_000_000_000_000)
            require(expected==state['stock'] and integer(d.get('stockVersion'),0,9_000_000_000_000)==state['stock_version'] and integer(d.get('revision'),1)==p['revision'],'Saldo ou cadastro mudou. Consulte novamente e reconte antes de confirmar.')
            counted=integer(d.get('counted'),0,1_000_000_000);reason=txt(d.get('reason'),'Motivo da conferência')
            delta=counted-expected;stamp=now()
            c.execute('INSERT INTO stock_counts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,p['id'],p['sku'],p['name'],expected,counted,delta,reason,stamp,self.operator,self.terminal))
            if delta:
                c.execute('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,p['id'],delta,'count',rid,1,reason,stamp))
            return {'id':rid,'product':p['id'],'expected':expected,'counted':counted,'delta':delta,'stock':counted,'at':stamp}
        return self.command('stock_count',rid,d,op)
    def count_lots(self,rid,d):
        def op(c,rid,d):
            p=self.product(c,d.get('id'));state=c.execute('SELECT COALESCE(sum(delta),0) stock,count(*) stock_version FROM movements WHERE org=? AND store=? AND product=?',(*self.scope,p['id'])).fetchone()
            expected=integer(d.get('expected'),-9_000_000_000_000,9_000_000_000_000)
            require(expected==state['stock'] and integer(d.get('stockVersion'),0,9_000_000_000_000)==state['stock_version'] and integer(d.get('revision'),1)==p['revision'],'Saldo ou cadastro mudou. Refaça a conferência.')
            latest=c.execute('SELECT id FROM lot_checks WHERE org=? AND store=? AND product=? ORDER BY rowid DESC LIMIT 1',(*self.scope,p['id'])).fetchone()
            require(d.get('previous')==(latest['id'] if latest else None),'Outra conferência foi registrada. Consulte de novo.')
            require(d.get('confirmed') is True and type(d.get('apply')) is bool,'Confirme a conferência e a opção de ajuste.')
            rows=d.get('lots');require(isinstance(rows,list) and len(rows)<=100,'Limite de 100 lotes por conferência.')
            unidentified=integer(d.get('unidentified'),0,1_000_000_000);total=unidentified;seen=set();items=[]
            for row in rows:
                require(isinstance(row,dict),'Lote inválido.');code=txt(row.get('code'),'Código do lote',60);key=code.casefold();require(key not in seen,'Lote repetido. Consolide a quantidade.');seen.add(key)
                expiry=row.get('expiry','');require(isinstance(expiry,str),'Validade inválida.')
                if expiry:
                    try:require(date.fromisoformat(expiry).isoformat()==expiry,'Validade inválida.')
                    except (ValueError,TypeError):raise RuleError('Validade inválida.')
                q=integer(row.get('qty'),0,1_000_000_000);total=integer(total+q,0,1_000_000_000);items.append({'code':code,'expiry':expiry,'qty':q})
            reason=txt(d.get('reason'),'Motivo da conferência');delta=total-expected;stamp=now();applied=d['apply']
            version=state['stock_version']+(1 if applied and delta else 0)
            c.execute('INSERT INTO lot_checks VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,p['id'],expected,version,p['revision'],unidentified,total,int(applied),reason,stamp,self.operator,self.terminal))
            for n,x in enumerate(items,1):c.execute('INSERT INTO lot_check_items VALUES(?,?,?,?,?,?,?)',(*self.scope,rid,n,x['code'],x['expiry'],x['qty']))
            if applied:
                c.execute('INSERT INTO stock_counts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,p['id'],p['sku'],p['name'],expected,total,delta,reason,stamp,self.operator,self.terminal))
                if delta:c.execute('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,p['id'],delta,'count',rid,1,reason,stamp))
            return {'id':rid,'product':p['id'],'expected':expected,'total':total,'unidentified':unidentified,'delta':delta,'applied':applied,'stock':total if applied else expected,'at':stamp}
        return self.command('lot-count',rid,d,op)
    def lot_count_history(self,pid):
        with self.connect() as c:
            c.execute('BEGIN');p=self.product(c,pid)
            state=c.execute('SELECT COALESCE(sum(delta),0) stock,count(*) version FROM movements WHERE org=? AND store=? AND product=?',(*self.scope,p['id'])).fetchone()
            history=[dict(x) for x in c.execute('SELECT id,expected,stock_version,product_revision,unidentified,total,applied,reason,at,operator,terminal FROM lot_checks WHERE org=? AND store=? AND product=? ORDER BY rowid DESC LIMIT 20',(*self.scope,p['id']))]
            latest=history[0].copy() if history else None
            if latest:
                latest['lots']=[dict(x) for x in c.execute('SELECT code,expiry,qty FROM lot_check_items WHERE org=? AND store=? AND check_id=? ORDER BY line',(*self.scope,latest['id']))]
                latest['stale']=latest['stock_version']!=state['version'] or latest['product_revision']!=p['revision']
            return {'product':p['id'],'unit':p['unit'],'stock':state['stock'],'stockVersion':state['version'],'revision':p['revision'],'latest':latest,'history':history,'type':'physical_snapshot'}
    def stock_history(self,start,end,pid='',kind=''):
        a,b=day_range(start,end)
        if pid:ident(pid)
        require(kind in ('','seed','purchase','sale','adjustment','count','return','auto_os_consumption'),'Tipo de movimento inválido.')
        with self.connect() as c:
            if pid:self.product(c,pid)
            args=(*self.scope,a,b,pid,pid)
            rows=c.execute("""
                SELECT * FROM (
                  SELECT m.id,m.product,p.sku,p.name,m.delta,m.source,m.source_id,m.reason,m.at,a.actor operator,a.terminal,NULL expected,NULL counted
                  FROM movements m JOIN products p ON p.org=m.org AND p.store=m.store AND p.id=m.product
                  LEFT JOIN audit a ON a.org=m.org AND a.store=m.store AND a.id=m.source_id
                  WHERE m.org=? AND m.store=? AND m.at>=? AND m.at<? AND (?='' OR m.product=?) AND m.source<>'count'
                  UNION ALL
                  SELECT id,product,sku,name,delta,'count' source,id source_id,reason,at,operator,terminal,expected,counted
                  FROM stock_counts WHERE org=? AND store=? AND at>=? AND at<? AND (?='' OR product=?)
                ) WHERE (?='' OR source=?) ORDER BY at DESC,id DESC LIMIT 201
            """,(*args,*args,kind,kind)).fetchall()
            return {'rows':[{**dict(x),'unit':self.product_unit(c,x['product'])} for x in rows[:200]],'truncated':len(rows)>200}
    def save_customer(self,rid,d):
        def op(c,rid,d):
            name=txt(d.get('name'),'Nome');raw=d.get('phone','')
            require(isinstance(raw,str) and len(raw)<=30 and bool(re.fullmatch(r'[0-9+() .-]*',raw)),'Telefone inválido.')
            phone=re.sub(r'[^0-9]','',raw)
            require(not phone or 10<=len(phone)<=13,'Telefone inválido. Informe DDD e número.')
            cid=new_id();c.execute('INSERT INTO customers VALUES(?,?,?,?)',(*self.scope,cid,name))
            if phone:c.execute('INSERT INTO customer_contacts VALUES(?,?,?,?)',(*self.scope,cid,phone))
            return {'id':cid,'name':name,'phone':phone}
        return self.command('customer',rid,d,op)
    def credit_rows(self,c,cid):
        sales=[dict(x) for x in c.execute("""SELECT cr.sale,cr.principal,cr.at,cr.due_on,
            COALESCE((SELECT sum(a.amount) FROM credit_allocations a WHERE a.org=cr.org AND a.store=cr.store AND a.sale=cr.sale),0) paid,
            COALESCE((SELECT sum(p.amount) FROM returns r JOIN return_payments p ON p.org=r.org AND p.store=r.store AND p.return_id=r.id WHERE r.org=cr.org AND r.store=cr.store AND r.sale=cr.sale AND p.method='fiado'),0) credited,
            COALESCE((SELECT sum(a.amount) FROM credit_refund_allocations a WHERE a.org=cr.org AND a.store=cr.store AND a.sale=cr.sale),0) refunded_paid
            FROM credits cr WHERE cr.org=? AND cr.store=? AND cr.customer=? ORDER BY cr.at,cr.sale""",(*self.scope,cid))]
        for x in sales:x.update(origin='sale',id=x['sale'])
        opening=[dict(x) for x in c.execute("""SELECT oc.id,oc.principal initial_principal,oc.cutoff,oc.due_on,oc.reference,oc.at,
            COALESCE((SELECT sum(a.amount) FROM opening_credit_allocations a WHERE a.org=oc.org AND a.store=oc.store AND a.opening=oc.id),0) gross_paid,
            COALESCE((SELECT sum(a.amount) FROM opening_credit_reversals a WHERE a.org=oc.org AND a.store=oc.store AND a.opening=oc.id),0) reversed,
            COALESCE((SELECT sum(a.delta) FROM opening_credit_adjustments a WHERE a.org=oc.org AND a.store=oc.store AND a.opening=oc.id),0) adjustment
            FROM opening_credits oc WHERE oc.org=? AND oc.store=? AND oc.customer=?""",(*self.scope,cid))]
        for x in opening:x.update(origin='opening',sale=None,principal=x['initial_principal']+x['adjustment'],paid=x['gross_paid']-x['reversed'],credited=0,refunded_paid=0)
        return sorted(sales+opening,key=lambda x:(x.get('cutoff') or x['at'][:10],x['at'],x['id']))
    def save_opening_credit(self,rid,d):
        def op(c,rid,d):
            cid=ident(d.get('customer'));require(c.execute('SELECT 1 FROM customers WHERE org=? AND store=? AND id=?',(*self.scope,cid)).fetchone(),'Cliente não encontrado nesta loja.')
            require(d.get('confirmed') is True,'Confirme a conferência do saldo anterior.')
            require(not c.execute('SELECT 1 FROM opening_credits WHERE org=? AND store=? AND customer=?',(*self.scope,cid)).fetchone(),'Saldo anterior já cadastrado. Use a correção auditada.')
            amount=integer(d.get('amount'),1)
            try:cutoff=date.fromisoformat(d.get('cutoff'));require(cutoff.isoformat()==d['cutoff'] and cutoff<=local_today(),'Data de corte inválida.')
            except (ValueError,TypeError):raise RuleError('Informe a data de corte válida.')
            due=d.get('dueOn') or None
            if due:
                try:require(date.fromisoformat(due).isoformat()==due,'Vencimento inválido.')
                except (ValueError,TypeError):raise RuleError('Vencimento inválido.')
            reference=d.get('reference','');require(isinstance(reference,str) and len(reference.strip())<=120,'Referência inválida.')
            c.execute('INSERT INTO opening_credits VALUES(?,?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,cid,amount,cutoff.isoformat(),due,reference.strip(),now(),self.operator,self.terminal))
            return {'id':rid,'customer':cid,'amount':amount,'origin':'opening','cutoff':cutoff.isoformat()}
        return self.command('opening-credit',rid,d,op)
    def adjust_opening_credit(self,rid,d):
        def op(c,rid,d):
            cid=ident(d.get('customer'));oid=ident(d.get('opening'))
            x=next((x for x in self.credit_rows(c,cid) if x['origin']=='opening' and x['id']==oid),None)
            require(x,'Saldo anterior não encontrado nesta loja.')
            require(d.get('confirmed') is True,'Confirme a correção.')
            require(integer(d.get('expectedPrincipal'),0)==x['principal'],'Saldo de origem mudou. Atualize a consulta.')
            require(integer(d.get('expectedPaid'),0)==x['paid'],'Recebimentos mudaram. Atualize a consulta.')
            value=integer(d.get('principal'),x['paid']);delta=value-x['principal'];require(delta!=0,'Informe valor corrigido diferente do atual.')
            reason=txt(d.get('reason'),'Motivo da correção')
            c.execute('INSERT INTO opening_credit_adjustments VALUES(?,?,?,?,?,?,?,?,?)',(*self.scope,rid,oid,delta,reason,now(),self.operator,self.terminal))
            return {'id':rid,'opening':oid,'customer':cid,'principal':value,'delta':delta,'origin':'opening'}
        return self.command('opening-credit-adjust',rid,d,op)
    def credit_outstanding(self,c,sale):
        row=c.execute('SELECT customer FROM credits WHERE org=? AND store=? AND sale=?',(*self.scope,sale)).fetchone()
        require(row,'Conta a receber não encontrada.')
        x=next(x for x in self.credit_rows(c,row['customer']) if x['sale']==sale)
        return x['principal']-x['paid']-x['credited']
    def customer_search(self,q='',pending=False):
        q=str(q).strip()[:100].casefold()
        if q and re.fullmatch(r'[0-9+() .-]+',q):q=re.sub(r'[^0-9]','',q)
        with self.connect() as c:
            rows=c.execute("""SELECT c.id,c.name,COALESCE(t.phone,'') phone FROM customers c
              LEFT JOIN customer_contacts t ON t.org=c.org AND t.store=c.store AND t.customer=c.id
              WHERE c.org=? AND c.store=? ORDER BY c.name,c.id""",self.scope).fetchall()
            result=[]
            for x in rows:
                if q and q not in (x['name']+' '+x['phone']+' '+x['id']).casefold():continue
                balance=sum(y['principal']-y['paid']-y['credited'] for y in self.credit_rows(c,x['id']))
                if pending and not balance:continue
                result.append({**dict(x),'balance':balance})
                if len(result)>=60:break
            return result
    def credit_account(self,cid):
        with self.connect() as c:
            c.execute('BEGIN')
            customer=c.execute("""SELECT c.id,c.name,COALESCE(t.phone,'') phone FROM customers c LEFT JOIN customer_contacts t ON t.org=c.org AND t.store=c.store AND t.customer=c.id WHERE c.org=? AND c.store=? AND c.id=?""",(*self.scope,ident(cid))).fetchone()
            require(customer,'Cliente não encontrado nesta loja.')
            rows=self.credit_rows(c,cid)
            for x in rows:
                x['balance']=x['principal']-x['paid']-x['credited'];x['paid_net']=x['paid']-x['refunded_paid']
            receipts=[dict(x) for x in c.execute('SELECT r.id,r.at,r.amount,r.method,r.terminal,r.operator,COALESCE((SELECT sum(a.amount) FROM credit_refund_allocations a WHERE a.org=r.org AND a.store=r.store AND a.receipt=r.id),0) refunded FROM credit_receipts r WHERE r.org=? AND r.store=? AND r.customer=? ORDER BY r.at DESC,r.id DESC LIMIT 101',(*self.scope,cid))]
            for r in receipts:
                allocation=c.execute('SELECT a.opening,a.amount,COALESCE((SELECT sum(v.amount) FROM opening_credit_reversals v WHERE v.org=a.org AND v.store=a.store AND v.receipt=a.receipt AND v.opening=a.opening),0) reversed,s.closed_at FROM opening_credit_allocations a JOIN credit_receipts cr ON cr.org=a.org AND cr.store=a.store AND cr.id=a.receipt JOIN shifts s ON s.org=cr.org AND s.store=cr.store AND s.id=cr.shift WHERE a.org=? AND a.store=? AND a.receipt=?',(*self.scope,r['id'])).fetchone()
                if allocation:r.update(opening=allocation['opening'],opening_reversed=allocation['reversed'],opening_available=allocation['amount']-allocation['reversed'],original_open=allocation['closed_at'] is None)
            refunds=[dict(x) for x in c.execute('SELECT r.id,r.sale,r.at,r.reason,r.terminal,r.operator,sum(a.amount) amount FROM credit_refund_allocations a JOIN returns r ON r.org=a.org AND r.store=a.store AND r.id=a.return_id JOIN credits cr ON cr.org=a.org AND cr.store=a.store AND cr.sale=a.sale WHERE cr.org=? AND cr.store=? AND cr.customer=? GROUP BY r.id,r.sale,r.at,r.reason,r.terminal,r.operator ORDER BY r.at DESC,r.id DESC LIMIT 100',(*self.scope,cid))]
            opening=next((x for x in rows if x['origin']=='opening'),None)
            adjustments=[dict(x) for x in c.execute('SELECT id,delta,reason,at,operator,terminal FROM opening_credit_adjustments WHERE org=? AND store=? AND opening=? ORDER BY at DESC,id DESC LIMIT 100',(*self.scope,opening['id']))] if opening else []
            reversals=[dict(x) for x in c.execute('SELECT id,receipt,amount,method,kind,reason,at,actor,terminal FROM opening_credit_reversals WHERE org=? AND store=? AND opening=? ORDER BY at DESC,id DESC LIMIT 100',(*self.scope,opening['id']))] if opening else []
            return {'opening':opening,'openingAdjustments':adjustments,'openingReversals':reversals,'openingReversed':opening['reversed'] if opening else 0,'customer':dict(customer),'balance':sum(x['balance'] for x in rows),'outstanding':[x for x in rows if x['balance']>0][:200],'settled':[x for x in reversed(rows) if x['balance']==0][:100],'receipts':receipts[:100],'refunds':refunds,'refundedPaid':sum(x['refunded_paid'] for x in rows),'truncatedOpen':sum(x['balance']>0 for x in rows)>200}
    def settle_credit(self,rid,d):
        def op(c,rid,d):
            sh=self.shift_for(c,d);cid=ident(d.get('customer'))
            require(c.execute('SELECT 1 FROM customers WHERE org=? AND store=? AND id=?',(*self.scope,cid)).fetchone(),'Cliente não encontrado nesta loja.')
            method=d.get('method');require(isinstance(method,str) and method in RECEIPT_METHODS,'Forma de recebimento inválida.')
            rows=self.credit_rows(c,cid);balance=sum(x['principal']-x['paid']-x['credited'] for x in rows)
            require(integer(d.get('expectedBalance'),0,9_000_000_000_000)==balance,'Saldo mudou. Consulte o cliente novamente.')
            value=integer(d.get('amount'),1);require(value<=balance,'Recebimento excede o saldo a receber.')
            stamp=now();c.execute('INSERT INTO credit_receipts VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,cid,sh['id'],self.operator,self.terminal,stamp,method,value))
            left=value;alloc=[]
            for x in rows:
                pay=min(left,x['principal']-x['paid']-x['credited'])
                if pay>0:
                    if x['origin']=='opening':
                        c.execute('INSERT INTO opening_credit_allocations VALUES(?,?,?,?,?)',(*self.scope,rid,x['id'],pay));alloc.append({'opening':x['id'],'amount':pay})
                    else:
                        c.execute('INSERT INTO credit_allocations VALUES(?,?,?,?,?)',(*self.scope,rid,x['sale'],pay));alloc.append({'sale':x['sale'],'amount':pay})
                    left-=pay
                if left==0:break
            require(left==0,'Não foi possível conciliar o recebimento.')
            return {'id':rid,'customer':cid,'amount':value,'method':method,'balance':balance-value,'allocations':alloc,'at':stamp,'paymentStatus':'manual_record_only'}
        return self.command('credit_receipt',rid,d,op)
    def reverse_opening_receipt(self,rid,d):
        def op(c,rid,d):
            cid=ident(d.get('customer'));receipt=ident(d.get('receipt'));oid=ident(d.get('opening'))
            row=c.execute("""SELECT a.amount,r.method,r.shift,r.terminal,r.operator,r.customer,s.closed_at,
                COALESCE((SELECT sum(v.amount) FROM opening_credit_reversals v WHERE v.org=a.org AND v.store=a.store AND v.receipt=a.receipt AND v.opening=a.opening),0) reversed
                FROM opening_credit_allocations a JOIN credit_receipts r ON r.org=a.org AND r.store=a.store AND r.id=a.receipt
                JOIN shifts s ON s.org=r.org AND s.store=r.store AND s.id=r.shift
                JOIN opening_credits o ON o.org=a.org AND o.store=a.store AND o.id=a.opening AND o.customer=r.customer
                WHERE a.org=? AND a.store=? AND a.receipt=? AND a.opening=? AND r.customer=?""",(*self.scope,receipt,oid,cid)).fetchone()
            require(row,'Recebimento de saldo anterior não encontrado nesta loja.')
            available=row['amount']-row['reversed'];require(integer(d.get('expectedAvailable'),0)==available,'Recebimento mudou. Consulte novamente.')
            amount=integer(d.get('amount'),1,available);reason=txt(d.get('reason'),'Motivo do estorno')
            kind=d.get('kind');require(kind in ('correction','refund') and d.get('confirmed') is True,'Confirme o tipo e o motivo do estorno.')
            if kind=='correction':
                require(row['closed_at'] is None,'Correção de lançamento só no turno original aberto. Não altere o caixa fechado.')
                sh={'id':row['shift'],'terminal':row['terminal'],'operator':row['operator']}
            else:sh=self.shift_for(c,d)
            target=Database(self.path,*self.scope,terminal=sh['terminal'],operator=sh['operator'])
            require(row['method']!='dinheiro' or target.report(c,sh['id'])['expected']>=amount,'Dinheiro insuficiente no caixa do estorno.')
            c.execute('INSERT INTO opening_credit_reversals VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,receipt,oid,sh['id'],amount,row['method'],kind,reason,now(),self.operator,sh['operator'],sh['terminal']))
            return {'id':rid,'customer':cid,'receipt':receipt,'opening':oid,'amount':amount,'method':row['method'],'kind':kind,'available':available-amount,'paymentStatus':'manual_record_only'}
        return self.command('opening-credit-reverse',rid,d,op)
    def opening_shift_reversals(self,c,sid):
        methods={m:0 for m in sorted(RECEIPT_METHODS)}
        if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='opening_credit_reversals'").fetchone():
            for x in c.execute('SELECT method,sum(amount) total FROM opening_credit_reversals WHERE org=? AND store=? AND shift=? GROUP BY method',(*self.scope,sid)):methods[x['method']]=x['total']
        return methods
    def credit_shift_receipts(self,c,sid):
        methods={m:0 for m in sorted(RECEIPT_METHODS)}
        if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='credit_receipts'").fetchone():return methods
        for x in c.execute('SELECT method,sum(amount) total FROM credit_receipts WHERE org=? AND store=? AND shift=? GROUP BY method',(*self.scope,sid)):methods[x['method']]=x['total']
        return methods
    def current(self,c):
        return c.execute('SELECT * FROM shifts WHERE org=? AND store=? AND terminal=? AND closed_at IS NULL',(*self.scope,self.terminal)).fetchone()
    def open(self,rid,d):
        def op(c,rid,d):
            require(not self.current(c),'O caixa já está aberto.');
            if self.operator.startswith('pdv-user-'):require(not c.execute('SELECT 1 FROM shifts WHERE org=? AND store=? AND operator=? AND closed_at IS NULL',(*self.scope,self.operator)).fetchone(),'Operador já tem turno aberto em outro PDV.')
            opening=integer(d.get('opening'))
            c.execute('INSERT INTO shifts(org,store,id,terminal,operator,opened_at,opening) VALUES(?,?,?,?,?,?,?)',(*self.scope,rid,self.terminal,self.operator,now(),opening))
            return self.report(c,rid)
        return self.command('open',rid,d,op)
    def return_totals(self,c,sid):
        methods={m:0 for m in sorted(METHODS)}
        # Legacy fixture reads are supported before migration; production always initializes v5.
        if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='returns'").fetchone():return 0,0,methods
        row=c.execute('SELECT count(*) count,COALESCE(sum(total),0) total FROM returns WHERE org=? AND store=? AND shift=?',(*self.scope,sid)).fetchone()
        for x in c.execute('SELECT p.method,sum(p.amount) total FROM returns r JOIN return_payments p ON p.org=r.org AND p.store=r.store AND p.return_id=r.id WHERE r.org=? AND r.store=? AND r.shift=? GROUP BY p.method',(*self.scope,sid)):
            methods[x['method']]=x['total']
        return row['count'],row['total'],methods
    def report(self,c,sid):
        s=c.execute('SELECT * FROM shifts WHERE org=? AND store=? AND id=? AND terminal=?',(*self.scope,ident(sid),self.terminal)).fetchone();require(s,'Turno não encontrado.')
        rows=c.execute('SELECT p.method,sum(p.amount) total FROM payments p JOIN sales s ON s.org=p.org AND s.store=p.store AND s.id=p.sale WHERE s.org=? AND s.store=? AND s.shift=? GROUP BY p.method',(*self.scope,sid)).fetchall()
        methods={m:0 for m in sorted(METHODS)};methods.update({r['method']:r['total'] for r in rows})
        cash=c.execute('SELECT COALESCE(sum(CASE WHEN delta>0 THEN delta ELSE 0 END),0) supplies,COALESCE(-sum(CASE WHEN delta<0 THEN delta ELSE 0 END),0) withdrawals FROM cash_events WHERE org=? AND store=? AND shift=?',(*self.scope,sid)).fetchone()
        count=c.execute('SELECT count(*) FROM sales WHERE org=? AND store=? AND shift=?',(*self.scope,sid)).fetchone()[0]
        returns,refunded,refund_methods=self.return_totals(c,sid)
        credit_received=self.credit_shift_receipts(c,sid)
        credit_refunded=0
        if c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='credit_refund_allocations'").fetchone():
            credit_refunded=c.execute('SELECT COALESCE(sum(a.amount),0) FROM credit_refund_allocations a JOIN returns r ON r.org=a.org AND r.store=a.store AND r.id=a.return_id WHERE r.org=? AND r.store=? AND r.shift=?',(*self.scope,sid)).fetchone()[0]
        opening_reversed=self.opening_shift_reversals(c,sid)
        financial,_=self._auto_financial_totals(c,'x.org=? AND x.store=? AND x.shift=?',(*self.scope,sid))
        expected=s['opening']+financial['autoReceiptMethods']['dinheiro']-financial['autoReversalMethods']['dinheiro']+methods['dinheiro']+cash['supplies']-cash['withdrawals']-refund_methods['dinheiro']+credit_received['dinheiro']-opening_reversed['dinheiro']
        return {**financial,'shift':sid,'operator':s['operator'],'terminal':s['terminal'],'opening':s['opening'],'openedAt':s['opened_at'],'closedAt':s['closed_at'],'methods':methods,'gross':sum(methods.values()),'returns':returns,'refunded':refunded,'creditReceived':sum(credit_received.values()),'creditRefunded':credit_refunded,'creditReceiptMethods':credit_received,'openingCreditReversed':sum(opening_reversed.values()),'openingReversalMethods':opening_reversed,'refundMethods':refund_methods,'net':sum(methods.values())-refunded,'sales':count,'supplies':cash['supplies'],'withdrawals':cash['withdrawals'],'expected':expected,'counted':s['counted'],'difference':None if s['counted'] is None else s['counted']-expected}
    def shift_history(self,start,end,admin=False,terminal='',operator=''):
        a,b=day_range(start,end)
        if terminal:terminal=ident(terminal)
        if operator:operator=ident(operator)
        conditions=['org=?','store=?','opened_at>=?','opened_at<?'];args=[*self.scope,a,b]
        if not admin:conditions+=['terminal=?','operator=?'];args += [self.terminal,self.operator]
        else:
            if terminal:conditions.append('terminal=?');args.append(terminal)
            if operator:conditions.append('operator=?');args.append(operator)
        with self.connect() as c:
            rows=c.execute('SELECT id,terminal,operator,opened_at,closed_at,opening,counted FROM shifts WHERE '+' AND '.join(conditions)+' ORDER BY opened_at DESC,id DESC LIMIT 201',args).fetchall()
            return {'rows':[dict(x) for x in rows[:200]],'truncated':len(rows)>200}
    def shift_detail(self,sid,admin=False):
        with self.connect() as c:
            c.execute('BEGIN')
            row=c.execute('SELECT terminal,operator FROM shifts WHERE org=? AND store=? AND id=?'+('' if admin else ' AND terminal=? AND operator=?'),(*self.scope,ident(sid),*(() if admin else (self.terminal,self.operator)))).fetchone()
            require(row,'Turno não encontrado neste acesso.')
            return Database(self.path,*self.scope,terminal=row['terminal'],operator=row['operator']).report(c,sid)
    def weight_label_profile(self,c=None):
        if c is None:
            with self.connect() as con:return self.weight_label_profile(con)
        row=c.execute('SELECT value FROM meta WHERE key=?',('weight-label:'+':'.join(self.scope),)).fetchone()
        return json.loads(row[0]) if row else {'enabled':False,'prefix':'23','pluLength':6,'gramsPerUnit':1}
    def save_weight_label(self,rid,d):
        def op(c,rid,d):
            enabled=d.get('enabled');prefix=d.get('prefix');plu=d.get('pluLength');grams=d.get('gramsPerUnit')
            require(type(enabled) is bool and isinstance(prefix,str) and re.fullmatch(r'2[0-9]',prefix) and type(plu) is int and plu in (4,5,6) and type(grams) is int and grams in (1,10,100),'Perfil de etiqueta inválido.')
            profile={'enabled':enabled,'prefix':prefix,'pluLength':plu,'gramsPerUnit':grams}
            c.execute('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',('weight-label:'+':'.join(self.scope),canonical(profile)))
            return profile
        return self.command('weight-label',rid,d,op)
    def _auto_scope(self):
        return self.scope==(ORG,STORE)
    def _auto_config(self,c):
        if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='auto_material_settings'").fetchone():return {'enabled':False,'revision':0,'eligible':False}
        x=c.execute('SELECT enabled,revision FROM auto_material_settings WHERE org=? AND store=?',self.scope).fetchone()
        return {'enabled':bool(x['enabled']) if x else False,'revision':x['revision'] if x else 0,'eligible':self._auto_scope()}
    def _auto_reserved(self,c,pid):
        if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='auto_material_items'").fetchone():return 0
        return c.execute("""SELECT COALESCE(sum(i.qty),0) FROM auto_material_items i
            LEFT JOIN auto_material_closures x ON x.org=i.org AND x.store=i.store AND x.batch=i.batch
            WHERE i.org=? AND i.store=? AND i.product=? AND x.batch IS NULL""",(*self.scope,pid)).fetchone()[0]
    def _auto_product(self,c,pid,sku):
        p=self.product(c,pid)
        require(re.fullmatch(r'AUTO-DEMO-[0-9]{4}',sku) and p['sku']==sku and p['name']=='Peça fictícia '+sku[-4:] and p['unit']=='un','Peça não corresponde ao SKU fictício desta loja. Reexporte a consulta.')
        require(not c.execute('SELECT 1 FROM lot_checks WHERE org=? AND store=? AND product=? LIMIT 1',(*self.scope,pid)).fetchone(),'Peça com controle de lote requer fluxo próprio; não reserve neste piloto.')
        require(not c.execute('SELECT 1 FROM purchase_lots pl JOIN purchase_items pi ON pi.org=pl.org AND pi.store=pl.store AND pi.purchase=pl.purchase AND pi.line=pl.line WHERE pl.org=? AND pl.store=? AND pi.product=? LIMIT 1',(*self.scope,pid)).fetchone(),'Peça com lote recebido requer fluxo próprio.')
        return p
    def _auto_batch(self,c,bid):
        r=c.execute("""SELECT b.id,b.source_key sourceKey,b.order_code orderCode,b.at,b.actor,
            COALESCE(x.kind,'reserved') status,x.at closedAt FROM auto_material_batches b LEFT JOIN auto_material_closures x
            ON x.org=b.org AND x.store=b.store AND x.batch=b.id WHERE b.org=? AND b.store=? AND b.id=?""",(*self.scope,bid)).fetchone()
        require(r,'Reserva não encontrada nesta loja.')
        items=[dict(x) for x in c.execute('SELECT product productId,sku,qty qtyMillis,price priceCents,reference_id referenceId FROM auto_material_items WHERE org=? AND store=? AND batch=? ORDER BY sku',(*self.scope,bid))]
        pay=c.execute('SELECT r.id,x.id reversed FROM auto_financial_receipts r LEFT JOIN auto_financial_reversals x ON x.org=r.org AND x.store=r.store AND x.receipt=r.id WHERE r.org=? AND r.store=? AND r.batch=?',(*self.scope,bid)).fetchone()
        return {**dict(r),'items':items,'paymentStatus':('reversed' if pay['reversed'] else 'manual_record_only') if pay else 'not_registered','fiscalStatus':'not_issued'}
    def auto_material_state(self):
        with self.connect() as c:
            c.execute('BEGIN')
            cfg=self._auto_config(c)
            rows=c.execute('SELECT id FROM auto_material_batches WHERE org=? AND store=? ORDER BY at DESC LIMIT 201',self.scope).fetchall()
            require(len(rows)<=200,'Limite do piloto atingido.')
            batches=[self._auto_batch(c,x['id']) for x in rows]
            receipts=[self._auto_financial_record(c,x['id']) for x in c.execute('SELECT id FROM auto_financial_receipts WHERE org=? AND store=? ORDER BY at DESC LIMIT 200',self.scope)]
            return {**cfg,'batches':batches,'financialReceipts':receipts,'activeCount':sum(x['status']=='reserved' for x in batches),'pilot':True}
    def auto_material_enable(self,rid,d):
        def op(c,rid,d):
            require(self._auto_scope(),'Restrito à loja fictícia de homologação.')
            require(set(d)=={'enabled','revision'} and type(d['enabled']) is bool and integer(d['revision'],0)==self._auto_config(c)['revision'],'Configuração alterada. Atualize.')
            require(d['enabled'] or not c.execute('SELECT 1 FROM auto_material_batches b LEFT JOIN auto_material_closures x ON x.org=b.org AND x.store=b.store AND x.batch=b.id WHERE b.org=? AND b.store=? AND x.batch IS NULL LIMIT 1',self.scope).fetchone(),'Libere ou consuma as reservas antes de desativar.')
            c.execute('INSERT INTO auto_material_settings VALUES(?,?,?,?) ON CONFLICT(org,store) DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision',(*self.scope,int(d['enabled']),d['revision']+1))
            return self._auto_config(c)
        return self.command('auto-material-enable',rid,d,op)
    def _auto_packet(self,c,d):
        require(self._auto_scope(),'Restrito à loja fictícia de homologação.')
        require(isinstance(d,dict) and set(d)=={'schema','source','organizationId','unitId','orderCode','idempotencyKey','status','stockReserved','stockConsumed','items'},'Rascunho de materiais inválido.')
        require(d['schema']=='anna.auto.materials-draft.v1' and d['source']=='anna-auto' and (d['organizationId'],d['unitId'])==self.scope and d['status']=='draft_only' and d['stockReserved'] is False and d['stockConsumed'] is False,'Rascunho incompatível ou fora desta loja.')
        require(isinstance(d['orderCode'],str) and re.fullmatch(r'OS-[A-F0-9]{8}',d['orderCode']) and isinstance(d['idempotencyKey'],str) and re.fullmatch(r'anna-auto:[0-9a-f-]{36}:[1-8]:materials',d['idempotencyKey']),'Identificação da OS inválida.')
        request_id(d['idempotencyKey'].split(':')[1])
        require(isinstance(d['items'],list) and 1<=len(d['items'])<=8,'Use de 1 a 8 peças de catálogo com produto Commerce vinculado.')
        seen=set();rows=[]
        for x in d['items']:
            require(isinstance(x,dict) and set(x)=={'sku','title','qtyMillis','productId','referenceId','priceCents','availability'} and isinstance(x['sku'],str) and re.fullmatch(r'AUTO-DEMO-[0-9]{4}',x['sku']) and x['title']=='Peça fictícia '+x['sku'][-4:] and x['availability']=='confirm_in_stock','Material sem referência fictícia válida.')
            require(isinstance(x['productId'],str) and isinstance(x['referenceId'],str),'Peça sem vínculo Commerce. Exporte consulta recente e faça novo orçamento.')
            pid=request_id(x['productId']);request_id(x['referenceId']);require(pid not in seen,'Agrupe a mesma peça em uma linha.');seen.add(pid)
            p=self._auto_product(c,pid,x['sku']);q=integer(x['qtyMillis'],1000,100000);require(q%1000==0,'Peças devem ser unidades inteiras.')
            stock=self.stock(c,pid);held=self._auto_reserved(c,pid)
            rows.append({**x,'priceCents':integer(x['priceCents']), 'stockMillis':stock,'reservedMillis':held,'availableMillis':stock-held,'canReserve':stock-held>=q})
        return rows
    def auto_material_preview(self,d):
        with self.connect() as c:
            c.execute('BEGIN');rows=self._auto_packet(c,d)
            prior=c.execute('SELECT id,packet_hash FROM auto_material_batches WHERE org=? AND store=? AND source_key=?',(*self.scope,d['idempotencyKey'])).fetchone()
            digest=hashlib.sha256(canonical(d).encode()).hexdigest()
            if prior:require(hmac.compare_digest(prior['packet_hash'],digest),'Identificador de OS já utilizado com outro conteúdo.')
            else:
                require(not self._auto_financial_exists(c,d['orderCode'],d['idempotencyKey'].split(':')[1]),'OS já possui recebimento registrado.')
                require(not c.execute('SELECT 1 FROM auto_material_batches WHERE org=? AND store=? AND (order_code=? OR substr(source_key,1,46)=?)',(*self.scope,d['orderCode'],d['idempotencyKey'][:46])).fetchone(),'Esta OS já possui histórico de reserva.')
            return {'orderCode':d['orderCode'],'items':rows,'canReserve':not prior and self._auto_config(c)['enabled'] and all(x['canReserve'] for x in rows),'existing':self._auto_batch(c,prior['id']) if prior else None,'mode':'preview_only'}
    def auto_material_reserve(self,rid,d):
        def op(c,rid,d):
            require(self._auto_scope(),'Restrito à loja fictícia de homologação.')
            require(isinstance(d,dict) and isinstance(d.get('idempotencyKey'),str),'Rascunho inválido.')
            digest=hashlib.sha256(canonical(d).encode()).hexdigest()
            prior=c.execute('SELECT id,packet_hash FROM auto_material_batches WHERE org=? AND store=? AND source_key=?',(*self.scope,d['idempotencyKey'])).fetchone()
            if prior:
                require(hmac.compare_digest(prior['packet_hash'],digest),'Identificador de OS já utilizado com outro conteúdo.')
                return self._auto_batch(c,prior['id'])
            require(self._auto_config(c)['enabled'],'Ative a integração de oficina no piloto.')
            rows=self._auto_packet(c,d)
            require(not self._auto_financial_exists(c,d['orderCode'],d['idempotencyKey'].split(':')[1]),'OS já possui recebimento registrado.')
            require(not c.execute('SELECT 1 FROM auto_material_batches WHERE org=? AND store=? AND (order_code=? OR substr(source_key,1,46)=?)',(*self.scope,d['orderCode'],d['idempotencyKey'][:46])).fetchone(),'Esta OS já possui histórico de reserva.')
            require(all(x['canReserve'] for x in rows),'Saldo disponível insuficiente para reservar; nenhuma peça reservada.')
            require(c.execute('SELECT count(*) FROM auto_material_batches WHERE org=? AND store=?',self.scope).fetchone()[0]<200,'Limite do piloto atingido.')
            c.execute('INSERT INTO auto_material_batches VALUES(?,?,?,?,?,?,?,?)',(*self.scope,rid,d['idempotencyKey'],digest,d['orderCode'],self.operator,now()))
            for x in rows:c.execute('INSERT INTO auto_material_items VALUES(?,?,?,?,?,?,?,?)',(*self.scope,rid,x['productId'],x['sku'],x['qtyMillis'],x['priceCents'],x['referenceId']))
            return self._auto_batch(c,rid)
        return self.command('auto-material-reserve',rid,d,op)
    def auto_material_close(self,rid,d):
        def op(c,rid,d):
            require(self._auto_scope() and self._auto_config(c)['enabled'],'Integração de oficina indisponível.')
            require(set(d)=={'batch','action'} and d['action'] in ('released','consumed'),'Operação inválida.')
            bid=request_id(d['batch']);b=self._auto_batch(c,bid)
            require(b['status']=='reserved','Reserva já encerrada; consulte o histórico antes de repetir.')
            if d['action']=='consumed':
                for x in b['items']:
                    p=self._auto_product(c,x['productId'],x['sku']);require(self.stock(c,p['id'])>=self._auto_reserved(c,p['id']),'Divergência no estoque. Confira fisicamente antes de confirmar consumo.')
                for line,x in enumerate(b['items'],1):
                    c.execute('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,new_id(),x['productId'],-x['qtyMillis'],'auto_os_consumption',rid,line,'Consumo OS fictícia '+b['orderCode'],now()))
            c.execute('INSERT INTO auto_material_closures VALUES(?,?,?,?,?,?,?)',(*self.scope,bid,rid,d['action'],self.operator,now()))
            return self._auto_batch(c,bid)
        return self.command('auto-material-close',rid,d,op)
    def _auto_financial_exists(self,c,code,intake):
        return c.execute('SELECT id FROM auto_financial_receipts WHERE org=? AND store=? AND (order_code=? OR intake=?)',(*self.scope,code,intake)).fetchone()
    def _auto_financial_record(self,c,rid):
        r=c.execute('SELECT r.*,x.id reversal_id,x.at reversed_at,x.reason reversal_reason FROM auto_financial_receipts r LEFT JOIN auto_financial_reversals x ON x.org=r.org AND x.store=r.store AND x.receipt=r.id WHERE r.org=? AND r.store=? AND r.id=?',(*self.scope,rid)).fetchone()
        require(r,'Recebimento não encontrado.')
        return {'id':r['id'],'orderCode':r['order_code'],'sourceKey':r['source_key'],'batch':r['batch'],'shift':r['shift'],'terminal':r['terminal'],'operator':r['operator'],'at':r['at'],'total':r['total'],'payments':json.loads(r['payments']),'change':r['cash_received']-json.loads(r['payments']).get('dinheiro',0),'items':json.loads(r['packet'])['items'],'status':'reversed' if r['reversal_id'] else 'recorded','reversalId':r['reversal_id'],'reversedAt':r['reversed_at'],'reversalReason':r['reversal_reason'],'fiscalStatus':'not_issued','paymentStatus':'manual_record_only','stockChanged':False}
    def _auto_financial_preview(self,c,d):
        require(self._auto_scope(),'Restrito à loja fictícia de homologação.')
        require(isinstance(d,dict) and set(d)=={'schema','source','organizationId','unitId','orderCode','idempotencyKey','status','currency','paymentStatus','fiscalStatus','items','totalCents'},'Rascunho financeiro inválido.')
        require(d['schema']=='anna.auto.financial-draft.v1' and d['source']=='anna-auto' and (d['organizationId'],d['unitId'])==self.scope and d['status']=='draft_only' and d['currency']=='BRL' and d['paymentStatus']=='not_registered' and d['fiscalStatus']=='not_issued','Rascunho incompatível ou fora desta loja.')
        key=d['idempotencyKey'];code=d['orderCode'];require(isinstance(key,str) and re.fullmatch(r'anna-auto:[0-9a-f-]{36}:[1-8]',key) and isinstance(code,str) and re.fullmatch(r'OS-[A-F0-9]{8}',code),'Identificação de OS inválida.')
        intake=request_id(key.split(':')[1]);digest=hashlib.sha256(canonical(d).encode()).hexdigest()
        prior=self._auto_financial_exists(c,code,intake)
        if prior:
            row=c.execute('SELECT packet_hash FROM auto_financial_receipts WHERE org=? AND store=? AND id=?',(*self.scope,prior['id'])).fetchone()
            require(hmac.compare_digest(row['packet_hash'],digest),'OS já possui recebimento com outros dados; consulte o histórico.')
            return {'orderCode':code,'total':d['totalCents'],'items':d['items'],'canSettle':False,'existing':self._auto_financial_record(c,prior['id']),'reason':'OS já registrada.','batch':None}
        require(isinstance(d['items'],list) and 1<=len(d['items'])<=8,'Informe de 1 a 8 itens.')
        generic={'evaluation':'Avaliação administrativa','service':'Mão de obra (simulação)','part':'Peça fictícia','tire':'Pneu fictício','other':'Outro item fictício'}
        expected={};total=0
        for x in d['items']:
            require(isinstance(x,dict) and set(x)=={'code','title','quantityMillis','unitPriceCents','sku','productId','referenceId'},'Item financeiro inválido.')
            q=integer(x['quantityMillis'],1000,100000);price=integer(x['unitPriceCents']);require(q%1000==0,'Quantidade deve ser inteira.')
            total=integer(total+amount(price,q))
            if x['code']=='catalog_part':
                sku=x['sku'];require(isinstance(sku,str) and re.fullmatch(r'AUTO-DEMO-[0-9]{4}',sku) and x['title']=='Peça fictícia '+sku[-4:] and sku not in expected,'Peça de catálogo inválida ou repetida.')
                expected[sku]=(request_id(x['productId']),request_id(x['referenceId']),q,price)
            else:require(isinstance(x['code'],str) and x['code'] in generic and x['title']==generic[x['code']] and x['sku'] is None and x['productId'] is None and x['referenceId'] is None,'Item genérico inválido.')
        require(total>0 and total==integer(d['totalCents'],1),'Total diverge dos itens.')
        batches=c.execute('SELECT id,source_key,order_code FROM auto_material_batches WHERE org=? AND store=? AND (order_code=? OR substr(source_key,1,46)=?)',(*self.scope,code,key[:46])).fetchall()
        require(len(batches)<=1,'Histórico de materiais divergente.')
        batch=None;reason=''
        if expected:
            if not batches:reason='Reserve e confirme o consumo das peças de catálogo antes de receber.'
            else:
                row=batches[0];require(row['source_key']==key+':materials' and row['order_code']==code,'Materiais de outra revisão ou OS.')
                b=self._auto_batch(c,row['id']);actual={x['sku']:(x['productId'],x['referenceId'],x['qtyMillis'],x['priceCents']) for x in b['items']}
                require(expected==actual,'Materiais divergem do histórico de reserva.')
                if b['status']!='consumed':reason='Confirme o consumo da reserva antes de receber; reserva liberada não serve.'
                else:batch=b['id']
        else:require(not batches,'Esta OS tem reserva de peças. Não receba um rascunho sem os materiais.')
        if not self._auto_config(c)['enabled']:reason='Ative a integração fictícia.'
        sh=self.current(c)
        if not reason and (not sh or sh['operator']!=self.operator):reason='Abra o caixa deste administrador.'
        return {'orderCode':code,'total':total,'items':d['items'],'canSettle':not reason,'reason':reason,'existing':None,'batch':batch}
    def auto_financial_preview(self,d):
        with self.connect() as c:
            c.execute('BEGIN');return self._auto_financial_preview(c,d)
    def auto_financial_settle(self,rid,d):
        def op(c,rid,d):
            require(set(d)=={'draft','shift','payments','cashReceived','confirmed'} and d['confirmed'] is True,'Confirme recebimento manual fictício.')
            s=self.shift_for(c,d);draft=d['draft'];v=self._auto_financial_preview(c,draft)
            require(v['canSettle'],v['reason'] or 'OS já registrada.')
            tender=d['payments'];require(isinstance(tender,list) and 1<=len(tender)<=len(RECEIPT_METHODS),'Informe recebimentos manuais.')
            payments={}
            for t in tender:
                require(isinstance(t,dict) and set(t)=={'method','amount'} and isinstance(t['method'],str) and t['method'] in RECEIPT_METHODS and t['method'] not in payments,'Forma de pagamento inválida ou repetida.')
                payments[t['method']]=integer(t['amount'],1)
            require(sum(payments.values())==v['total'],'Soma dos recebimentos difere do total.')
            received=integer(d['cashReceived']);require(received>=payments.get('dinheiro',0) and ('dinheiro' in payments or received==0),'Troco somente sobre dinheiro.')
            require(c.execute('SELECT count(*) FROM auto_financial_receipts WHERE org=? AND store=?',self.scope).fetchone()[0]<200,'Limite do piloto atingido.')
            key=draft['idempotencyKey'];packet=canonical(draft)
            c.execute('INSERT INTO auto_financial_receipts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,key,key.split(':')[1],draft['orderCode'],hashlib.sha256(packet.encode()).hexdigest(),packet,v['batch'],s['id'],self.terminal,self.operator,now(),v['total'],canonical(payments),received))
            return self._auto_financial_record(c,rid)
        return self.command('auto-financial-settle',rid,d,op)
    def auto_financial_reverse(self,rid,d):
        def op(c,rid,d):
            require(self._auto_scope() and self._auto_config(c)['enabled'],'Integração de oficina indisponível.')
            require(set(d)=={'receipt','shift','reason','confirmed'} and d['confirmed'] is True,'Confirme a correção gerencial fictícia.')
            s=self.shift_for(c,d);record=self._auto_financial_record(c,request_id(d['receipt']));require(record['status']=='recorded','Recebimento já estornado.')
            reason=txt(d['reason'],'Motivo');require(self.report(c,s['id'])['expected']>=record['payments'].get('dinheiro',0),'Dinheiro esperado insuficiente para estorno.')
            c.execute('INSERT INTO auto_financial_reversals VALUES(?,?,?,?,?,?,?,?,?)',(*self.scope,record['id'],rid,s['id'],self.terminal,self.operator,now(),reason))
            return self._auto_financial_record(c,record['id'])
        return self.command('auto-financial-reverse',rid,d,op)
    def _auto_financial_totals(self,c,where,args):
        recv={m:0 for m in sorted(RECEIPT_METHODS)};rev=recv.copy();a=b=0;groups={};options=[]
        if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='auto_financial_receipts'").fetchone():return {'autoReceived':0,'autoReversed':0,'autoNet':0,'autoReceiptCount':0,'autoReversalCount':0,'autoReceiptMethods':recv,'autoReversalMethods':rev,'autoGroups':[]},options
        for query,target,kind in [('SELECT x.terminal,x.operator,x.payments FROM auto_financial_receipts x WHERE ',recv,'received'),('SELECT x.terminal,x.operator,r.payments FROM auto_financial_reversals x JOIN auto_financial_receipts r ON r.org=x.org AND r.store=x.store AND r.id=x.receipt WHERE ',rev,'reversed')]:
            for row in c.execute(query+where,args):
                data=json.loads(row['payments']);a+=kind=='received';b+=kind=='reversed'
                g=groups.setdefault((row['terminal'],row['operator']),{'terminal':row['terminal'],'operator':row['operator'],'received':0,'reversed':0})
                g[kind]+=sum(data.values())
                for k,v in data.items():target[k]+=v
                options.append({'terminal':row['terminal'],'operator':row['operator']})
        received=sum(recv.values());reversed=sum(rev.values())
        return {'autoReceived':received,'autoReversed':reversed,'autoNet':received-reversed,'autoReceiptCount':a,'autoReversalCount':b,'autoReceiptMethods':recv,'autoReversalMethods':rev,'autoGroups':list(groups.values())},options
    def store_segment(self):
        with self.connect() as c:
            row=c.execute('SELECT value FROM meta WHERE key=?',('store-segment:'+':'.join(self.scope),)).fetchone()
            return {'segment':row[0] if row and row[0] in STORE_SEGMENTS else 'general'}
    def save_store_segment(self,rid,d):
        def op(c,rid,d):
            require(set(d)=={'segment'} and isinstance(d['segment'],str) and d['segment'] in STORE_SEGMENTS,'Segmento inválido.')
            c.execute('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',('store-segment:'+':'.join(self.scope),d['segment']))
            return {'segment':d['segment']}
        return self.command('store-segment',rid,d,op)
    def save_brand(self,rid,d):
        def op(c,rid,d):
            name=txt(d.get('name'),'Nome da loja',80); logo=brand_logo(d.get('logo'))
            c.execute('UPDATE stores SET name=? WHERE org=? AND id=?',(name,*self.scope))
            # Scope includes stable org/store identifiers; no schema or sales changes.
            c.execute('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',('brand:'+':'.join(self.scope),logo or ''))
            return {'name':name,'hasLogo':bool(logo)}
        return self.command('brand',rid,d,op)
    def state(self):
        with self.connect() as c:
            s=self.current(c)
            last=c.execute('SELECT id FROM shifts WHERE org=? AND store=? AND terminal=? AND closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 1',(*self.scope,self.terminal)).fetchone()
            name=c.execute('SELECT name FROM stores WHERE org=? AND id=?',self.scope).fetchone()[0]
            logo=c.execute('SELECT value FROM meta WHERE key=?',('brand:'+':'.join(self.scope),)).fetchone()
            return {'version':VERSION,'instance':c.execute("SELECT value FROM meta WHERE key='instance'").fetchone()[0],'store':name,'storeLogo':logo[0] if logo and logo[0] else None,'terminal':self.terminal,'operator':self.operator,'pilot':True,'current':self.report(c,s['id']) if s else None,'last':self.report(c,last['id']) if last else None}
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
    def quote_status(self,row):
        return row['kind'] or ('expired' if row['expires_on']<local_today().isoformat() else 'open')
    def _quote_detail(self,c,qid):
        row=c.execute("""SELECT q.*,cl.kind,cl.sale,cl.reason,cl.at closed_at FROM quotes q LEFT JOIN quote_closures cl ON cl.org=q.org AND cl.store=q.store AND cl.quote=q.id WHERE q.org=? AND q.store=? AND q.id=?""",(*self.scope,ident(qid))).fetchone()
        require(row,'Orçamento não encontrado nesta loja.')
        items=[];convertible=self.quote_status(row)=='open'
        for x in c.execute('SELECT * FROM quote_items WHERE org=? AND store=? AND quote=? ORDER BY line',(*self.scope,qid)):
            p=c.execute('SELECT active,revision,price FROM products WHERE org=? AND store=? AND id=?',(*self.scope,x['product'])).fetchone()
            current=bool(p and p['active'] and p['revision']==x['revision'] and p['price']==x['price'] and self.product_unit(c,x['product'])==x['unit'])
            convertible=convertible and current
            items.append({'id':x['product'],'sku':x['sku'],'name':x['name'],'unit':x['unit'],'qty':x['qty'],'price':x['price'],'revision':x['revision'],'total':x['total'],'current':current,'stock':self.stock(c,x['product'])})
        return {'id':row['id'],'customer':row['customer_label'],'at':row['created_at'],'expiresOn':row['expires_on'],'total':row['total'],'status':self.quote_status(row),'sale':row['sale'],'reason':row['reason'],'items':items,'convertible':bool(convertible),'operator':row['operator'],'terminal':row['terminal']}
    def quote_detail(self,qid):
        with self.connect() as c:
            c.execute('BEGIN')
            return self._quote_detail(c,qid)
    def quote_history(self,start,end,code=''):
        a,b=day_range(start,end)
        require(isinstance(code,str) and bool(re.fullmatch(r'[a-fA-F0-9-]{0,36}',code.strip())),'Código de orçamento inválido.')
        with self.connect() as c:
            rows=c.execute("""SELECT q.id,q.customer_label,q.created_at,q.expires_on,q.total,cl.kind,cl.sale FROM quotes q
              LEFT JOIN quote_closures cl ON cl.org=q.org AND cl.store=q.store AND cl.quote=q.id
              WHERE q.org=? AND q.store=? AND q.created_at>=? AND q.created_at<? AND q.id LIKE ? ORDER BY q.created_at DESC,q.id DESC LIMIT 201""",(*self.scope,a,b,code.strip().lower()+'%')).fetchall()
            return {'rows':[{'id':r['id'],'customer':r['customer_label'],'at':r['created_at'],'expiresOn':r['expires_on'],'total':r['total'],'status':self.quote_status(r),'sale':r['sale']} for r in rows[:200]],'truncated':len(rows)>200}
    def save_quote(self,rid,d):
        def op(c,rid,d):
            label=d.get('customer','')
            require(isinstance(label,str) and len(label.strip())<=100,'Nome de referência inválido.')
            days=integer(d.get('days'),1,30);expires=(local_today()+timedelta(days=days)).isoformat()
            items=d.get('items');require(isinstance(items,list) and 1<=len(items)<=99 and all(isinstance(x,dict) for x in items),'Informe itens do orçamento.')
            ids=[ident(x.get('id')) for x in items];require(len(set(ids))==len(ids),'Agrupe itens iguais.')
            total=0;lines=[]
            for i in items:
                p=self.product(c,i['id']);q=integer(i.get('qty'),1,MAX_QTY)
                require(integer(i.get('revision'),1)==p['revision'],'Cadastro alterado; atualize a consulta.')
                sub=amount(p['price'],q);total=integer(total+sub);lines.append((p,q,sub))
            require(total>0,'Orçamento deve ter valor positivo.')
            stamp=now();c.execute('INSERT INTO quotes VALUES(?,?,?,?,?,?,?,?,?)',(*self.scope,rid,label.strip(),stamp,expires,self.operator,self.terminal,total))
            for n,(p,q,sub) in enumerate(lines,1):
                c.execute('INSERT INTO quote_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,n,p['id'],p['sku'],p['name'],p['unit'],q,p['price'],p['revision'],sub))
            return {'id':rid,'customer':label.strip(),'expiresOn':expires,'total':total,'status':'open'}
        return self.command('quote',rid,d,op)
    def cancel_quote(self,rid,d):
        def op(c,rid,d):
            q=self._quote_detail(c,d.get('quote'))
            require(q['status'] in ('open','expired'),'Orçamento já encerrado.')
            reason=txt(d.get('reason'),'Motivo')
            c.execute('INSERT INTO quote_closures VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,q['id'],rid,'cancelled',None,reason,now(),self.operator,self.terminal))
            return {'id':q['id'],'status':'cancelled','reason':reason}
        return self.command('quote_cancel',rid,d,op)
    def _lot_projection(self,c,p):
        pid=p['id'];state=c.execute('SELECT COALESCE(sum(delta),0) stock,count(*) version FROM movements WHERE org=? AND store=? AND product=?',(*self.scope,pid)).fetchone()
        baseline=c.execute('SELECT * FROM lot_checks WHERE org=? AND store=? AND product=? ORDER BY rowid DESC LIMIT 1',(*self.scope,pid)).fetchone()
        base={'product':pid,'stock':state['stock'],'stockVersion':state['version'],'baseline':baseline['id'] if baseline else None,'unit':p['unit']}
        def blocked(reason):return {**base,'ready':False,'reason':reason,'lots':[],'unidentified':None}
        if not baseline:return blocked('Sem conferência física por lote.')
        if not baseline['applied'] and baseline['expected']!=baseline['total']:return blocked('Conferência física divergiu do estoque geral. Reconcilie antes de atribuir lotes.')
        if baseline['stock_version']>state['version'] or baseline['product_revision']!=p['revision']:return blocked('Cadastro ou histórico mudou. Refaça a conferência física.')
        if state['version']-baseline['stock_version']>1000:return blocked('Muitas movimentações desde a última conferência. Refaça a contagem.')
        lots={x['code'].casefold():dict(x) for x in c.execute('SELECT code,expiry,qty FROM lot_check_items WHERE org=? AND store=? AND check_id=?',(*self.scope,baseline['id']))};unidentified=baseline['unidentified']
        moves=c.execute('SELECT delta,source,source_id,line AS source_line FROM movements WHERE org=? AND store=? AND product=? ORDER BY rowid LIMIT 1001 OFFSET ?',(*self.scope,pid,baseline['stock_version'])).fetchall()
        for m in moves:
            delta=m['delta']
            if m['source']=='purchase':
                received=0
                for x in c.execute('SELECT code,expiry,qty FROM purchase_lots WHERE org=? AND store=? AND purchase=? AND line=?',(*self.scope,m['source_id'],m['source_line'])):
                    k=x['code'].casefold();prior=lots.get(k)
                    if prior and prior['expiry']!=x['expiry']:return blocked('Mesmo código de lote com validade divergente. Confira fisicamente.')
                    if prior:prior['qty']+=x['qty']
                    else:lots[k]=dict(x)
                    received+=x['qty']
                if received>delta:return blocked('Entrada por lote inconsistente.')
                unidentified+=delta-received
            elif m['source']=='sale':
                sold=-delta;alloc=c.execute('SELECT code,expiry,qty,baseline FROM sale_lot_allocations WHERE org=? AND store=? AND sale=? AND line=?',(*self.scope,m['source_id'],m['source_line'])).fetchall()
                if not alloc:
                    if any(x['qty']>0 for x in lots.values()) or unidentified<sold:return blocked('Venda sem lote confirmado após a conferência. Refaça a contagem.')
                    unidentified-=sold
                else:
                    if sum(x['qty'] for x in alloc)!=sold:return blocked('Saída por lote inconsistente.')
                    for x in alloc:
                        prior=lots.get(x['code'].casefold())
                        if not prior or prior['expiry']!=x['expiry'] or prior['qty']<x['qty'] or x['baseline']!=baseline['id']:return blocked('Saída por lote não conciliada. Refaça a conferência.')
                        prior['qty']-=x['qty']
            elif m['source']=='return':
                alloc=c.execute('SELECT s.code,s.expiry,a.qty FROM return_lot_allocations a JOIN sale_lot_allocations s ON s.org=a.org AND s.store=a.store AND s.sale=a.sale AND s.line=a.line AND s.lot_seq=a.lot_seq JOIN return_items r ON r.org=a.org AND r.store=a.store AND r.return_id=a.return_id AND r.line=a.line AND r.sale=a.sale WHERE a.org=? AND a.store=? AND a.return_id=? AND a.line=? AND r.restock=1',(*self.scope,m['source_id'],m['source_line'])).fetchall()
                if sum(x['qty'] for x in alloc)!=delta:return blocked('Devolução sem lote confirmado. Refaça a conferência.')
                for x in alloc:
                    k=x['code'].casefold();prior=lots.get(k)
                    if prior and prior['expiry']!=x['expiry']:return blocked('Validade de lote devolvido divergente. Refaça a conferência.')
                    if prior:prior['qty']+=x['qty']
                    else:lots[k]=dict(x)
            else:return blocked('Ajuste ou outra movimentação sem lotes confirmados. Refaça a conferência.')
        if sum(x['qty'] for x in lots.values())+unidentified!=state['stock']:return blocked('Projeção por lote não concilia com estoque geral.')
        day=local_today().isoformat()
        rows=[{**x,'expired':bool(x['expiry'] and x['expiry']<day)} for x in sorted(lots.values(),key=lambda x:(not bool(x['expiry']),x['expiry'],x['code'])) if x['qty']>0]
        return {**base,'ready':True,'reason':'','lots':rows,'unidentified':unidentified}
    def lot_projection(self,pid):
        with self.connect() as c:
            c.execute('BEGIN');return self._lot_projection(c,self.product(c,pid))
    def _sale_lots(self,c,p,qty,selection):
        if selection is None:return []
        require(isinstance(selection,dict) and selection.get('confirmed') is True,'Confirme fisicamente os lotes selecionados.')
        projection=self._lot_projection(c,p)
        require(projection['ready'],'Lotes indisponíveis. Refaça a conferência ou remova a atribuição de lote para venda não rastreada.')
        require(selection.get('baseline')==projection['baseline'] and selection.get('stockVersion')==projection['stockVersion'],'Lotes mudaram. Atualize a seleção ou retire a atribuição.')
        raw=selection.get('lots');require(isinstance(raw,list) and 1<=len(raw)<=100,'Informe lotes para a quantidade total.')
        seen=set();result=[]
        for x in raw:
            require(isinstance(x,dict),'Lote inválido.');code=txt(x.get('code'),'Lote',60);k=code.casefold();require(k not in seen,'Lote repetido.');seen.add(k)
            match=next((x for x in projection['lots'] if x['code'].casefold()==k),None)
            require(match and match['expiry']==x.get('expiry') and not match['expired'],'Lote indisponível, vencido ou alterado. Confira a seleção.')
            q=integer(x.get('qty'),1,match['qty']);result.append({'code':match['code'],'expiry':match['expiry'],'qty':q,'baseline':projection['baseline']})
        require(sum(x['qty'] for x in result)==qty,'Confirme lotes que somem exatamente a quantidade da venda ou remova a atribuição.')
        return result
    def sale(self,rid,d):
        def op(c,rid,d):
            s=self.shift_for(c,d);items=d.get('items');require(isinstance(items,list) and 1<=len(items)<=99,'Informe itens.')
            require(all(isinstance(x,dict) for x in items),'Item inválido.')
            ids=[ident(x.get('id')) for x in items];require(len(set(ids))==len(ids),'Agrupe o mesmo produto em uma linha.')
            lines=[];total=0
            for i in items:
                p=self.product(c,i['id']);qty=integer(i.get('qty'),1,MAX_QTY)
                held=self._auto_reserved(c,p['id']);require(not held or self.stock(c,p['id'])-qty>=held,'Parte do estoque está reservada para oficina. Confira a disponibilidade; não prometa a mesma peça.')
                require(type(i.get('revision')) is int and i['revision']==p['revision'],'Preço alterado; revise o carrinho.')
                sub=amount(p['price'],qty);total=integer(total+sub)
                lines.append((p,qty,sub))
            lot_map={i['id']:self._sale_lots(c,p,q,i.get('lotSelection')) for i,(p,q,sub) in zip(items,lines)}
            require(total>0,'Venda deve ter valor positivo.')
            quote=d.get('quote')
            if quote:
                q=self._quote_detail(c,quote);require(q['convertible'],'Orçamento encerrado, vencido ou com cadastro alterado. Gere um novo.')
                require({x['id']:(x['qty'],x['revision']) for x in q['items']}=={p['id']:(qty,p['revision']) for p,qty,sub in lines} and q['total']==total,'Venda diverge do orçamento. Desvincule ou revise o orçamento.')
            tender=d.get('payments');require(isinstance(tender,list) and 1<=len(tender)<=len(METHODS) and all(isinstance(x,dict) for x in tender),'Pagamento inválido.')
            amounts={}
            for t in tender:
                method=t.get('method');require(isinstance(method,str) and method in METHODS and method not in amounts,'Forma inválida ou repetida.');amounts[method]=integer(t.get('amount'),1)
            require(sum(amounts.values())==total,'Soma dos recebimentos difere do total.')
            received=integer(d.get('cashReceived',amounts.get('dinheiro',0)));require(received>=amounts.get('dinheiro',0) and ('dinheiro' in amounts or received==0),'Troco somente sobre dinheiro.')
            cid=d.get('customer')
            if cid:require(c.execute('SELECT 1 FROM customers WHERE org=? AND store=? AND id=?',(*self.scope,ident(cid))).fetchone(),'Cliente de outra loja ou inexistente.')
            credit=amounts.get('fiado',0);due=None
            if credit:
                require(cid,'Selecione cliente cadastrado para vender fiado.')
                try:due_date=date.fromisoformat(d.get('dueOn',''))
                except (TypeError,ValueError):raise RuleError('Informe vencimento válido.')
                require(due_date.isoformat()==d.get('dueOn') and local_today()<=due_date<=local_today()+timedelta(days=365),'Vencimento deve estar nos próximos 365 dias.')
                due=due_date.isoformat()
            created_at=now();c.execute('INSERT INTO sales VALUES(?,?,?,?,?,?,?,?,?)',(*self.scope,rid,s['id'],self.terminal,self.operator,created_at,total,cid or None))
            warnings=[];receipt=[]
            for n,(p,qty,sub) in enumerate(lines,1):
                c.execute('INSERT INTO sale_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,n,p['id'],p['sku'],p['name'],qty,p['cost'],p['price'],sub,p['revision']))
                c.execute('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,new_id(),p['id'],-qty,'sale',rid,n,'Venda local',now()))
                for k,x in enumerate(lot_map[p['id']],1):c.execute('INSERT INTO sale_lot_allocations VALUES(?,?,?,?,?,?,?,?,?)',(*self.scope,rid,n,k,x['code'],x['expiry'],x['qty'],x['baseline']))
                stock=self.stock(c,p['id'])
                if stock<0:warnings.append({'product':p['name'],'stock':stock,'unit':p['unit']})
                receipt.append({'name':p['name'],'sku':p['sku'],'qty':qty,'price':p['price'],'total':sub,'unit':p['unit'],'lots':[{k:v for k,v in x.items() if k!='baseline'} for x in lot_map[p['id']]]})
            for method,value in amounts.items():c.execute('INSERT INTO payments VALUES(?,?,?,?,?)',(*self.scope,rid,method,value))
            if credit:c.execute('INSERT INTO credits VALUES(?,?,?,?,?,?,?)',(*self.scope,rid,cid,credit,now(),due))
            if quote:c.execute('INSERT INTO quote_closures VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,quote,rid,'converted',rid,'Venda vinculada',now(),self.operator,self.terminal))
            return {'id':rid,'shift':s['id'],'created_at':created_at,'terminal':self.terminal,'operator':self.operator,'total':total,'payments':amounts,'change':received-amounts.get('dinheiro',0),'quote':quote or None,'credit':credit,'dueOn':due,'warnings':warnings,'items':receipt,'fiscalStatus':'not_issued','paymentStatus':'manual_record_only'}
        return self.command('sale',rid,d,op)
    def contingency_catalog(self):
        # One consistent, read-only snapshot with only sale catalogue data, never costs, clients or credentials.
        with self.connect() as c:
            c.execute('BEGIN')
            count=c.execute('SELECT count(*) FROM products WHERE org=? AND store=? AND active=1',self.scope).fetchone()[0]
            require(count<=20000,'Catálogo acima de 20 mil produtos; não foi criada cópia incompleta.')
            rows=[dict(x) for x in c.execute("""SELECT p.id,p.sku,p.name,p.price,p.revision,COALESCE(u.value,'un') unit
                FROM products p LEFT JOIN meta u ON u.key='product-unit:'||p.org||':'||p.store||':'||p.id
                WHERE p.org=? AND p.store=? AND p.active=1 ORDER BY p.sku,p.id""",self.scope)]
            return {'version':1,'instance':c.execute("SELECT value FROM meta WHERE key='instance'").fetchone()[0],'operator':self.operator,'terminal':self.terminal,'at':now(),'products':rows,'weightLabel':self.weight_label_profile(c)}
    def contingency_draft_status(self,rid):
        rid=request_id(rid)
        with self.connect() as c:
            row=c.execute('SELECT total,operator,terminal FROM sales WHERE org=? AND store=? AND id=?',(*self.scope,rid)).fetchone()
            if row and row['operator']==self.operator and row['terminal']==self.terminal:return {'state':'confirmed','id':rid,'total':row['total']}
            if row or c.execute('SELECT 1 FROM commands WHERE org=? AND store=? AND id=?',(*self.scope,rid)).fetchone():return {'state':'conflict'}
            return {'state':'unrecorded'}
    def receipt(self,code,admin=False):
        require(isinstance(code,str) and bool(re.fullmatch(r'[a-fA-F0-9-]{8,36}',code.strip())),'Informe o código da venda (ao menos 8 caracteres).')
        code=code.strip().lower()
        with self.connect() as c:
            c.execute('BEGIN')
            rows=c.execute("SELECT id,created_at,terminal,operator,total FROM sales WHERE org=? AND store=? AND id LIKE ?"+("" if admin else " AND terminal=? AND operator=?")+" LIMIT 2",(*self.scope,code+'%',*(() if admin else (self.terminal,self.operator)))).fetchall()
            require(len(rows)==1,'Venda não encontrada neste acesso ou código ambíguo. Informe o código completo.')
            row=dict(rows[0]);sid=row['id']
            items=[{**dict(x),'unit':self.product_unit(c,x['product'])} for x in c.execute("SELECT product,sku,name,qty,unit_price price,total FROM sale_items WHERE org=? AND store=? AND sale=? ORDER BY line",(*self.scope,sid))]
            for n,x in enumerate(items,1):x['lots']=[dict(y) for y in c.execute('SELECT code,expiry,qty FROM sale_lot_allocations WHERE org=? AND store=? AND sale=? AND line=? ORDER BY lot_seq',(*self.scope,sid,n))]
            methods={x['method']:x['amount'] for x in c.execute('SELECT method,amount FROM payments WHERE org=? AND store=? AND sale=?',(*self.scope,sid))}
            prior=c.execute("SELECT response FROM commands WHERE org=? AND store=? AND id=? AND kind='sale'",(*self.scope,sid)).fetchone()
            change=json.loads(prior['response']).get('change') if prior else None
            due=c.execute('SELECT due_on FROM credits WHERE org=? AND store=? AND sale=?',(*self.scope,sid)).fetchone()
            refunded=c.execute('SELECT COALESCE(sum(total),0) FROM returns WHERE org=? AND store=? AND sale=?',(*self.scope,sid)).fetchone()[0]
            return {**row,'items':items,'payments':methods,'change':change,'credit':methods.get('fiado',0),'dueOn':due[0] if due else None,'refunded':refunded,'fiscalStatus':'not_issued','paymentStatus':'manual_record_only'}
    def sales_history(self,start,end,code=''):
        a,b=day_range(start,end)
        require(isinstance(code,str) and bool(re.fullmatch(r'[a-fA-F0-9-]{0,36}',code.strip())),'Código de venda inválido.')
        code=code.strip().lower()
        with self.connect() as c:
            rows=c.execute("""SELECT s.id,s.created_at,s.terminal,s.operator,s.total,
              COALESCE((SELECT sum(r.total) FROM returns r WHERE r.org=s.org AND r.store=s.store AND r.sale=s.id),0) refunded
              FROM sales s WHERE s.org=? AND s.store=? AND s.created_at>=? AND s.created_at<? AND s.id LIKE ?
              ORDER BY s.created_at DESC,s.id DESC LIMIT 201""",(*self.scope,a,b,code+'%')).fetchall()
            return {'rows':[dict(x) for x in rows[:200]],'truncated':len(rows)>200}
    def credit_refund_sources(self,c,sale):
        # Preserve receipt-level attribution; never refund more than its allocation to this sale.
        return [dict(x) for x in c.execute("""SELECT a.receipt,r.method,a.amount,
          COALESCE((SELECT sum(f.amount) FROM credit_refund_allocations f WHERE f.org=a.org AND f.store=a.store AND f.receipt=a.receipt AND f.sale=a.sale),0) refunded
          FROM credit_allocations a JOIN credit_receipts r ON r.org=a.org AND r.store=a.store AND r.id=a.receipt
          WHERE a.org=? AND a.store=? AND a.sale=? ORDER BY r.at,a.receipt""",(*self.scope,sale))]
    def _sale_detail(self,c,sale):
        row=c.execute('SELECT id,created_at,terminal,operator,total FROM sales WHERE org=? AND store=? AND id=?',(*self.scope,ident(sale))).fetchone()
        require(row,'Venda não encontrada nesta loja.')
        items=c.execute("""SELECT i.line,i.product,i.sku,i.name,i.qty,i.unit_price price,i.unit_cost cost,i.total,
          COALESCE((SELECT sum(x.qty) FROM return_items x WHERE x.org=i.org AND x.store=i.store AND x.sale=i.sale AND x.line=i.line),0) returned,
          COALESCE((SELECT sum(x.qty) FROM return_items x WHERE x.org=i.org AND x.store=i.store AND x.sale=i.sale AND x.line=i.line AND x.restock=1),0) restocked
          FROM sale_items i WHERE i.org=? AND i.store=? AND i.sale=? ORDER BY i.line""",(*self.scope,sale)).fetchall()
        items=[{**dict(x),'unit':self.product_unit(c,x['product'])} for x in items]
        for x in items:
            x['lots']=[dict(z) for z in c.execute('SELECT a.lot_seq,a.code,a.expiry,a.qty,COALESCE((SELECT sum(r.qty) FROM return_lot_allocations r WHERE r.org=a.org AND r.store=a.store AND r.sale=a.sale AND r.line=a.line AND r.lot_seq=a.lot_seq),0) returned FROM sale_lot_allocations a WHERE a.org=? AND a.store=? AND a.sale=? AND a.line=? ORDER BY a.lot_seq',(*self.scope,sale,x['line']))]
            x['lotHistoryComplete']=bool(x['lots']) and sum(z['returned'] for z in x['lots'])==x['returned']
        methods={x['method']:x['amount'] for x in c.execute('SELECT method,amount FROM payments WHERE org=? AND store=? AND sale=?',(*self.scope,sale))}
        refund={x['method']:x['total'] for x in c.execute('SELECT p.method,sum(p.amount) total FROM returns r JOIN return_payments p ON p.org=r.org AND p.store=r.store AND p.return_id=r.id WHERE r.org=? AND r.store=? AND r.sale=? GROUP BY p.method',(*self.scope,sale))}
        sources=self.credit_refund_sources(c,sale) if 'fiado' in methods else []
        paid_refunds={m:sum(x['refunded'] for x in sources if x['method']==m) for m in RECEIPT_METHODS}
        paid_remaining={m:sum(x['amount']-x['refunded'] for x in sources if x['method']==m) for m in RECEIPT_METHODS}
        immediate={m:methods.get(m,0)-refund.get(m,0)+paid_refunds[m] for m in RECEIPT_METHODS}
        remaining={m:immediate[m]+paid_remaining[m] for m in RECEIPT_METHODS if m in methods or paid_remaining[m]>0}
        debt=self.credit_outstanding(c,sale) if 'fiado' in methods else 0
        if 'fiado' in methods:remaining['fiado']=debt
        records=[dict(x) for x in c.execute('SELECT id,at,reason,total,terminal,operator FROM returns WHERE org=? AND store=? AND sale=? ORDER BY at DESC,id DESC',(*self.scope,sale))]
        for r in records:r['lots']=[dict(x) for x in c.execute('SELECT i.name,a.code,a.expiry,z.qty,ri.restock FROM return_lot_allocations z JOIN sale_lot_allocations a ON a.org=z.org AND a.store=z.store AND a.sale=z.sale AND a.line=z.line AND a.lot_seq=z.lot_seq JOIN return_items ri ON ri.org=z.org AND ri.store=z.store AND ri.return_id=z.return_id AND ri.line=z.line JOIN sale_items i ON i.org=z.org AND i.store=z.store AND i.sale=z.sale AND i.line=z.line WHERE z.org=? AND z.store=? AND z.return_id=? ORDER BY z.line,z.lot_seq',(*self.scope,r['id']))]
        return {**dict(row),'items':items,'methods':methods,'remainingPayments':remaining,'immediateRemaining':immediate,'paidCreditRemaining':paid_remaining,'creditDebtRemaining':debt,'creditVersion':len(sources),'returns':records,'returnVersion':len(records),'refunded':sum(r['total'] for r in records)}
    def sale_detail(self,sale):
        with self.connect() as c:
            c.execute('BEGIN')
            return self._sale_detail(c,sale)
    def _return_lots(self,p,q,restock,selection):
        if selection is None:return []
        require(isinstance(selection,dict) and selection.get('confirmed') is True and p['lotHistoryComplete'],'Histórico de lote incompleto ou sem confirmação. Realize devolução sem atribuição e reconte.')
        raw=selection.get('lots');require(isinstance(raw,list) and 1<=len(raw)<=100,'Informe lotes devolvidos.')
        result=[];seen=set();day=local_today().isoformat()
        for x in raw:
            require(isinstance(x,dict),'Lote inválido.');seq=integer(x.get('lotSeq'),1,100);require(seq not in seen,'Lote repetido.');seen.add(seq)
            original=next((z for z in p['lots'] if z['lot_seq']==seq),None);require(original,'Lote não pertence à venda.')
            qty=integer(x.get('qty'),1,original['qty']-original['returned'])
            require(not restock or not original['expiry'] or original['expiry']>=day,'Lote vencido não deve voltar ao estoque disponível. Desmarque a recomposição.')
            result.append({'lotSeq':seq,'code':original['code'],'expiry':original['expiry'],'qty':qty})
        require(sum(x['qty'] for x in result)==q,'Lotes devolvidos devem somar a quantidade do item.')
        return result
    def return_sale(self,rid,d):
        def op(c,rid,d):
            shift=self.shift_for(c,d)
            sale=ident(d.get('sale'));detail=self._sale_detail(c,sale)
            require(integer(d.get('returnVersion'),0,9_000_000_000)==detail['returnVersion'],'A venda já foi atualizada. Consulte os itens novamente.')
            if 'fiado' in detail['methods']:require(integer(d.get('creditVersion'),0,9_000_000_000)==detail['creditVersion'],'Recebimentos mudaram. Consulte a venda novamente.')
            reason=txt(d.get('reason'),'Motivo da devolução')
            rows=d.get('items');require(isinstance(rows,list) and 1<=len(rows)<=99 and all(isinstance(x,dict) for x in rows),'Selecione itens da devolução.')
            keys=[integer(x.get('line'),1,99) for x in rows];require(len(set(keys))==len(keys),'Item repetido.')
            by={x['line']:x for x in detail['items']};total=0;lines=[];lot_map={}
            for x in rows:
                p=by.get(x['line']);require(p,'Item não pertence à venda.')
                q=integer(x.get('qty'),1,MAX_QTY);require(q<=p['qty']-p['returned'],'Quantidade maior que o saldo a devolver.')
                require(type(x.get('restock')) is bool,'Informe se o produto retorna ao estoque.')
                # Difference of cumulative rounded quantities ensures the final centavo is refunded exactly once.
                val=((p['price']*(p['returned']+q)+500)//1000)-((p['price']*p['returned']+500)//1000)
                cost=(((p['cost']*(p['restocked']+q)+500)//1000)-((p['cost']*p['restocked']+500)//1000)) if x['restock'] else 0
                total=integer(total+val);lines.append((p,q,x['restock'],val,cost));lot_map[p['line']]=self._return_lots(p,q,x['restock'],x.get('lotSelection'))
            require(integer(d.get('expectedTotal'))==total,'Valor calculado diverge. Consulte novamente.')
            payments=d.get('payments');require(isinstance(payments,list) and len(payments)<=len(METHODS) and all(isinstance(x,dict) for x in payments),'Estorno inválido.')
            amounts={}
            for x in payments:
                method=x.get('method');require(isinstance(method,str) and method in detail['remainingPayments'] and method not in amounts,'Forma de estorno inválida ou repetida.')
                amount_paid=integer(x.get('amount'),1);require(amount_paid<=detail['remainingPayments'][method],'Estorno excede o valor original disponível.');amounts[method]=amount_paid
            require(sum(amounts.values())==total,'A soma dos estornos deve corresponder ao valor devolvido.')
            # Immediate tender first within each actual method; refund a settled credit receipt only after
            # the still-outstanding debt on the original sale has been abated.
            paid_refund={m:max(0,amounts.get(m,0)-detail['immediateRemaining'][m]) for m in RECEIPT_METHODS}
            if sum(paid_refund.values())>0:
                require(amounts.get('fiado',0)==detail['creditDebtRemaining'],'Abata primeiro o fiado ainda em aberto antes de reembolsar recebimentos.')
            refund_sources=[]
            if sum(paid_refund.values())>0:
                for source in self.credit_refund_sources(c,sale):
                    m=source['method'];value=min(paid_refund[m],source['amount']-source['refunded'])
                    if value:refund_sources.append({'receipt':source['receipt'],'method':m,'amount':value});paid_refund[m]-=value
                require(not any(paid_refund.values()),'Recebimentos insuficientes para o reembolso.')

            require(self.report(c,shift['id'])['expected']>=amounts.get('dinheiro',0),'Dinheiro insuficiente no caixa atual para devolver.')
            stamp=now()
            c.execute('INSERT INTO returns VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,sale,shift['id'],self.terminal,self.operator,stamp,reason,total))
            for p,q,restock,val,cost in lines:
                c.execute('INSERT INTO return_items VALUES(?,?,?,?,?,?,?,?,?)',(*self.scope,rid,sale,p['line'],q,int(restock),val,cost))
                for x in lot_map[p['line']]:c.execute('INSERT INTO return_lot_allocations VALUES(?,?,?,?,?,?,?)',(*self.scope,rid,sale,p['line'],x['lotSeq'],x['qty']))
                if restock:c.execute('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,new_id(),p['product'],q,'return',rid,p['line'],reason,stamp))
            for k,v in amounts.items():c.execute('INSERT INTO return_payments VALUES(?,?,?,?,?)',(*self.scope,rid,k,v))
            for x in refund_sources:c.execute('INSERT INTO credit_refund_allocations VALUES(?,?,?,?,?,?)',(*self.scope,rid,x['receipt'],sale,x['amount']))
            return {'id':rid,'sale':sale,'total':total,'methods':amounts,'creditRefunds':refund_sources,'reason':reason,'at':stamp,'items':[{'line':p['line'],'name':p['name'],'qty':q,'unit':p['unit'],'restock':restock,'total':val,'lots':lot_map[p['line']]} for p,q,restock,val,cost in lines],'paymentStatus':'manual_record_only','fiscalStatus':'not_issued'}
        return self.command('return',rid,d,op)
    def _purchase_lots(self,raw,qty):
        require(isinstance(raw,list) and len(raw)<=12 and all(isinstance(x,dict) for x in raw),'Informe até 12 lotes por produto.')
        result=[];seen=set();total=0
        for row in raw:
            code=txt(row.get('code'),'Código do lote',60)
            expiry=row.get('expiry','');require(isinstance(expiry,str),'Validade inválida.')
            if expiry:
                try:require(date.fromisoformat(expiry).isoformat()==expiry,'Validade inválida.')
                except (ValueError,TypeError):raise RuleError('Validade inválida.')
            q=integer(row.get('qty'),1,qty);total+=q
            key=code.casefold();require(key not in seen,'Lote duplicado na mesma linha. Consolide a quantidade e confira a validade.');seen.add(key)
            result.append({'code':code,'expiry':expiry,'qty':q})
        require(total<=qty,'Quantidade dos lotes excede a quantidade recebida.')
        return result
    def purchase_lot_history(self,q='',status='all'):
        q=str(q).strip()[:100];require(status in ('all','expired','soon','undated','valid'),'Filtro de validade inválido.')
        day=local_today().isoformat();soon=(local_today()+timedelta(days=30)).isoformat()
        with self.connect() as c:
            rows=c.execute("""SELECT l.purchase,l.line,l.lot_seq,l.code,l.expiry,l.qty,i.product,i.sku,i.name,p.supplier,p.doc,p.received_at,
               CASE WHEN l.expiry='' THEN 'undated' WHEN l.expiry<? THEN 'expired' WHEN l.expiry<=? THEN 'soon' ELSE 'valid' END status
               FROM purchase_lots l JOIN purchase_items i ON i.org=l.org AND i.store=l.store AND i.purchase=l.purchase AND i.line=l.line
               JOIN purchases p ON p.org=l.org AND p.store=l.store AND p.id=l.purchase
               WHERE l.org=? AND l.store=? AND (instr(lower(i.name),lower(?))>0 OR instr(lower(i.sku),lower(?))>0 OR instr(lower(l.code),lower(?))>0)
               AND (?='all' OR (?='undated' AND l.expiry='') OR (?='expired' AND l.expiry<>'' AND l.expiry<?) OR (?='soon' AND l.expiry>=? AND l.expiry<=?) OR (?='valid' AND l.expiry>?))
               ORDER BY CASE WHEN l.expiry='' THEN 1 ELSE 0 END,l.expiry,p.received_at DESC,l.purchase,l.line,l.lot_seq LIMIT 201""",
               (day,soon,*self.scope,q,q,q,status,status,status,day,status,day,soon,status,soon)).fetchall()
            return {'rows':[{**dict(x),'unit':self.product_unit(c,x['product'])} for x in rows[:200]],'truncated':len(rows)>200,'type':'received_lots_only'}
    def purchase(self,rid,d):
        def op(c,rid,d):
            supplier=txt(d.get('supplier'),'Fornecedor')
            raw=d.get('document','')
            require(isinstance(raw,str) and len(raw.strip())<=100,'Referência da nota inválida.')
            document=raw.strip() or None
            is_nfe=bool(document and re.fullmatch(r'[0-9]{44}',document))
            key=('nfe:'+document if is_nfe else supplier.casefold()+'|'+document.casefold()) if document else None
            if key:require(not c.execute('SELECT 1 FROM purchases WHERE org=? AND store=? AND (doc_key=? OR (?=1 AND doc=?))',(*self.scope,key,int(is_nfe),document)).fetchone(),'Documento já recebido nesta loja.' if is_nfe else 'Documento já recebido para esse fornecedor.')
            items=d.get('items')
            require(isinstance(items,list) and 1<=len(items)<=99 and all(isinstance(x,dict) for x in items),'Informe itens da compra.')
            ids=[ident(x.get('id')) for x in items]
            require(len(set(ids))==len(ids),'Agrupe o mesmo produto em uma linha.')
            lines=[];total=0
            for item in items:
                p=self.product(c,item['id']);q=integer(item.get('qty'),1,MAX_QTY);cost=integer(item.get('unitCost'));sub=amount(cost,q)
                require(type(item.get('updateCost')) is bool,'Informe se deseja atualizar o custo.')
                require(type(item.get('revision')) is int and item['revision']==p['revision'],'Produto alterado; atualize os itens da entrada.')
                total=integer(total+sub);lines.append((p,q,cost,sub,item['updateCost'],self._purchase_lots(item.get('lots',[]),q)))
            stamp=now();c.execute('INSERT INTO purchases VALUES(?,?,?,?,?,?,?,?,?)',(*self.scope,rid,supplier,document,key,stamp,total,self.operator))
            receipt=[]
            for n,(p,q,cost,sub,update,lots) in enumerate(lines,1):
                rev=p['revision']
                if update and cost!=p['cost']:
                    rev+=1;c.execute('UPDATE products SET cost=?,revision=? WHERE org=? AND store=? AND id=?',(cost,rev,*self.scope,p['id']))
                    c.execute('INSERT INTO price_history VALUES(?,?,?,?,?,?,?)',(*self.scope,p['id'],rev,cost,p['price'],stamp))
                c.execute('INSERT INTO purchase_items VALUES(?,?,?,?,?,?,?,?,?,?,?)',(*self.scope,rid,n,p['id'],p['sku'],p['name'],q,cost,sub,rev))
                c.execute('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)',(*self.scope,new_id(),p['id'],q,'purchase',rid,n,'Entrada comercial',stamp))
                for i,lot in enumerate(lots,1):c.execute('INSERT INTO purchase_lots VALUES(?,?,?,?,?,?,?,?)',(*self.scope,rid,n,i,lot['code'],lot['expiry'],lot['qty']))
                receipt.append({'id':p['id'],'name':p['name'],'qty':q,'unitCost':cost,'total':sub,'stock':self.stock(c,p['id']),'revision':rev,'unit':p['unit'],'lots':lots})
            return {'id':rid,'supplier':supplier,'document':document,'total':total,'items':receipt,'fiscalStatus':'reference_only','at':stamp}
        return self.command('purchase',rid,d,op)
    def purchase_history(self,start,end):
        a,b=day_range(start,end)
        with self.connect() as c:
            return [dict(x) for x in c.execute('SELECT id,supplier,doc,received_at,total,operator FROM purchases WHERE org=? AND store=? AND received_at>=? AND received_at<? ORDER BY received_at DESC LIMIT 200',(*self.scope,a,b))]
    def sales_report(self,start,end,terminal='',operator=''):
        a,b=day_range(start,end)
        if terminal:ident(terminal)
        if operator:ident(operator)
        with self.connect() as c:
            args=[*self.scope,a,b,terminal,terminal,operator,operator]
            base="s.org=? AND s.store=? AND s.created_at>=? AND s.created_at<? AND (?='' OR s.terminal=?) AND (?='' OR s.operator=?)"
            # Sales aggregate independent of items/payment multiplicity.
            allsales=c.execute('SELECT count(*) count,COALESCE(sum(total),0) gross FROM sales s WHERE '+base,args).fetchone()
            pay=c.execute('SELECT p.method,sum(p.amount) total FROM sales s JOIN payments p ON p.org=s.org AND p.store=s.store AND p.sale=s.id WHERE '+base+' GROUP BY p.method',args).fetchall()
            groups=c.execute('SELECT s.terminal,s.operator,count(*) sales,sum(s.total) gross FROM sales s WHERE '+base+' GROUP BY s.terminal,s.operator ORDER BY gross DESC',args).fetchall()
            product=c.execute('SELECT i.product, i.sku, max(i.name) name,sum(i.qty) qty,sum(i.total) gross,sum((i.unit_cost*i.qty+500)/1000) cost FROM sales s JOIN sale_items i ON i.org=s.org AND i.store=s.store AND i.sale=s.id WHERE '+base+' GROUP BY i.product,i.sku ORDER BY gross DESC,i.sku LIMIT 100',args).fetchall()
            costs=c.execute('SELECT COALESCE(sum((i.unit_cost*i.qty+500)/1000),0) cost FROM sales s JOIN sale_items i ON i.org=s.org AND i.store=s.store AND i.sale=s.id WHERE '+base,args).fetchone()
            methods={m:0 for m in sorted(METHODS)};methods.update({x['method']:x['total'] for x in pay})
            # options are scoped, and independent of selected filter.
            options=c.execute('SELECT DISTINCT terminal,operator FROM sales WHERE org=? AND store=? AND created_at>=? AND created_at<?',(*self.scope,a,b)).fetchall()
            negatives=c.execute('SELECT p.id,p.sku,p.name,sum(m.delta) stock FROM products p JOIN movements m ON m.org=p.org AND m.store=p.store AND m.product=p.id WHERE p.org=? AND p.store=? AND p.active=1 GROUP BY p.id,p.sku,p.name HAVING sum(m.delta)<0 ORDER BY stock,p.sku LIMIT 100',self.scope).fetchall()
            rbase="r.org=? AND r.store=? AND r.at>=? AND r.at<? AND (?='' OR r.terminal=?) AND (?='' OR r.operator=?)"
            returns=c.execute('SELECT count(*) count,COALESCE(sum(r.total),0) total FROM returns r WHERE '+rbase,args).fetchone()
            refund_methods={m:0 for m in sorted(METHODS)}
            refund_methods.update({x['method']:x['total'] for x in c.execute('SELECT p.method,sum(p.amount) total FROM returns r JOIN return_payments p ON p.org=r.org AND p.store=r.store AND p.return_id=r.id WHERE '+rbase+' GROUP BY p.method',args)})
            returned_cost=c.execute('SELECT COALESCE(sum(i.cost_reversal),0) total FROM returns r JOIN return_items i ON i.org=r.org AND i.store=r.store AND i.return_id=r.id WHERE '+rbase,args).fetchone()['total']
            return_groups=c.execute('SELECT r.terminal,r.operator,count(*) returns,sum(r.total) refunded FROM returns r WHERE '+rbase+' GROUP BY r.terminal,r.operator ORDER BY refunded DESC',args).fetchall()
            options=list(options)+c.execute('SELECT DISTINCT terminal,operator FROM returns WHERE org=? AND store=? AND at>=? AND at<?',(*self.scope,a,b)).fetchall()
            cbase="org=? AND store=? AND at>=? AND at<? AND (?='' OR terminal=?) AND (?='' OR operator=?)"
            credit_methods={m:0 for m in sorted(RECEIPT_METHODS)}
            credit_methods.update({x['method']:x['total'] for x in c.execute('SELECT method,sum(amount) total FROM credit_receipts WHERE '+cbase+' GROUP BY method',args)})
            options=list(options)+c.execute('SELECT DISTINCT terminal,operator FROM credit_receipts WHERE org=? AND store=? AND at>=? AND at<?',(*self.scope,a,b)).fetchall()
            opening_reversed={m:0 for m in sorted(RECEIPT_METHODS)}
            opening_reversed.update({x['method']:x['total'] for x in c.execute('SELECT method,sum(amount) total FROM opening_credit_reversals WHERE '+cbase+' GROUP BY method',args)})
            options=list(options)+c.execute('SELECT DISTINCT terminal,operator FROM opening_credit_reversals WHERE org=? AND store=? AND at>=? AND at<?',(*self.scope,a,b)).fetchall()
            credit_refunded=c.execute('SELECT COALESCE(sum(a.amount),0) total FROM credit_refund_allocations a JOIN returns r ON r.org=a.org AND r.store=a.store AND r.id=a.return_id WHERE '+rbase,args).fetchone()['total']
            financial,auto_options=self._auto_financial_totals(c,"x.org=? AND x.store=? AND x.at>=? AND x.at<? AND (?='' OR x.terminal=?) AND (?='' OR x.operator=?)",args)
            options=list(options)+auto_options
            return {**financial,'start':start,'end':end,'sales':allsales['count'],'gross':allsales['gross'],'cost':costs['cost'],'grossMargin':allsales['gross']-costs['cost'],'returns':returns['count'],'refunded':returns['total'],'net':allsales['gross']-returns['total'],'returnedCost':returned_cost,'netCost':costs['cost']-returned_cost,'netMargin':allsales['gross']-returns['total']-costs['cost']+returned_cost,'creditReceived':sum(credit_methods.values()),'creditRefunded':credit_refunded,'creditReceiptMethods':credit_methods,'openingCreditReversed':sum(opening_reversed.values()),'openingReversalMethods':opening_reversed,'refundMethods':refund_methods,'returnGroups':[dict(x) for x in return_groups],'methods':methods,'groups':[dict(x) for x in groups],'products':[{**dict(x),'unit':self.product_unit(c,x['product'])} for x in product],'terminals':sorted({x['terminal'] for x in options}),'operators':sorted({x['operator'] for x in options}),'negativeStock':[{**dict(x),'unit':self.product_unit(c,x['id'])} for x in negatives]}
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

    def commercial_draft_preview(self,d):
        require(isinstance(d,dict),'Rascunho inválido.')
        if d.get('source')=='anna-barber':
            result=self.import_draft_preview(d)
            return {'source':'anna-barber','itemCount':len(d['items']),'totalCents':result['totalCents'],'status':'preview_only','paymentStatus':'not_registered','fiscalStatus':'not_issued','canPost':False}
        source=d.get('source')
        require(isinstance(source,str) and source in ('anna-food','anna-auto') and d.get('schema')=='anna.commercial.order-draft.v1' and d.get('status')=='draft_only' and d.get('currency')=='BRL' and d.get('paymentStatus')=='not_registered' and d.get('fiscalStatus')=='not_issued','Rascunho incompatível ou já registrado.')
        require(d.get('organizationId')==self.scope[0] and d.get('unitId')==self.scope[1],'Rascunho fora da organização ou loja.')
        key=txt(d.get('idempotencyKey'),'Chave',150);require(key.startswith(source+':'),'Chave de origem inválida.')
        its=d.get('items');require(isinstance(its,list) and 1<=len(its)<=99,'Itens inválidos.')
        total=0
        for x in its:
            require(isinstance(x,dict),'Item inválido.');txt(x.get('title'),'Item');total=integer(total+amount(integer(x.get('unitPriceCents')),integer(x.get('quantityMillis'),1,MAX_QTY)))
        require(total==integer(d.get('totalCents')),'Total divergente.')
        return {'source':source,'itemCount':len(its),'totalCents':total,'status':'preview_only','paymentStatus':'not_registered','fiscalStatus':'not_issued','canPost':False}

    def food_preview_destination(self):
        # Identification, not a credential. The endpoint is restricted to the local demonstration.
        with self.connect() as conn:
            instance=conn.execute("SELECT value FROM meta WHERE key='instance'").fetchone()[0]
        return {'schema':'anna.food.preview-target.v1','organizationId':self.scope[0],'unitId':self.scope[1],'instance':instance,'mode':'demonstration'}

    def food_batch_preview(self,envelope):
        # Explicitly distinct from a sale/import. The enclosing server denies licensed and LAN modes.
        require(isinstance(envelope,dict) and set(envelope)=={'schema','target','source','drafts','split','status'},'Arquivo de prévia inválido.')
        require(envelope['schema']=='anna.food.pdv-preview.v1' and envelope['status']=='preview_only','Prévia incompatível.')
        require(envelope['target']==self.food_preview_destination(),'Identificação do PDV diferente. Gere um novo arquivo para esta instalação.')
        source=envelope['source']
        require(isinstance(source,dict) and set(source)=={'organizationId','unitId'} and source['organizationId']=='2a17b944-5d32-426a-b73d-8ae2a870db86','Origem fictícia AnnA One não confirmada.')
        request_id(source['unitId'])
        drafts=envelope['drafts'];require(isinstance(drafts,list) and 1<=len(drafts)<=100,'Quantidade de pedidos inválida.')
        total=0;count=0;ids=set()
        for d in drafts:
            require(isinstance(d,dict) and d.get('source')=='anna-food' and d.get('organizationId')==source['organizationId'] and d.get('unitId')==source['unitId'],'Pedidos fora da origem.')
            k=d.get('idempotencyKey');require(isinstance(k,str) and k.startswith('anna-food:'),'Identificador inválido.')
            request_id(k[10:]);require(k not in ids,'Pedido duplicado no arquivo.');ids.add(k)
            # Existing validator handles amounts and state. No data is inserted, and the original scope is checked above.
            r=self.commercial_draft_preview({**d,'organizationId':self.scope[0],'unitId':self.scope[1]})
            total=integer(total+r['totalCents']);count+=r['itemCount']
        split=envelope['split']
        if split is not None:
            require(isinstance(split,list) and 1<=len(split)<=20,'Divisão inválida.')
            require(sum(integer(n,1) for n in split)==total,'Divisão não confere com os pedidos.')
        return {'source':'anna-food','orderCount':len(drafts),'itemCount':count,'totalCents':total,'split':split,'status':'preview_only','paymentStatus':'not_registered','fiscalStatus':'not_issued','canPost':False}

