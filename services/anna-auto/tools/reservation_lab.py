"""Executable reservation proof on a NEW fictitious Commerce SQLite database only.

Not a production migration, daemon, HTTP integration or commercial installation.
Use the real Commerce Database.command and Database.sale in the same SQLite
transaction. No independent stock counter.
"""
import importlib.util
import re
from pathlib import Path

ROOT=Path(__file__).resolve().parents[3]
_spec=importlib.util.spec_from_file_location("commerce_reservation_core",ROOT/"services/anna-gestao-comercial/core.py")
core=importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(core)

SCHEMA="""
CREATE TABLE auto_lab_reservations(
 org TEXT NOT NULL,store TEXT NOT NULL,id TEXT NOT NULL,product TEXT NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),os TEXT NOT NULL,at TEXT NOT NULL,
 PRIMARY KEY(org,store,id), FOREIGN KEY(org,store,product) REFERENCES products(org,store,id));
CREATE TABLE auto_lab_reservation_closures(
 org TEXT NOT NULL,store TEXT NOT NULL,reservation TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('released','consumed')),at TEXT NOT NULL,
 PRIMARY KEY(org,store,reservation), UNIQUE(org,store,id),FOREIGN KEY(org,store,reservation) REFERENCES auto_lab_reservations(org,store,id));
CREATE VIEW auto_lab_active AS SELECT r.* FROM auto_lab_reservations r LEFT JOIN auto_lab_reservation_closures x ON x.org=r.org AND x.store=r.store AND x.reservation=r.id WHERE x.reservation IS NULL;
CREATE TRIGGER auto_lab_reserved_sale_guard BEFORE INSERT ON movements
 WHEN NEW.source='sale' AND NEW.delta<0
 AND (SELECT COALESCE(sum(qty),0) FROM auto_lab_active WHERE org=NEW.org AND store=NEW.store AND product=NEW.product)>0
 AND (SELECT COALESCE(sum(delta),0) FROM movements WHERE org=NEW.org AND store=NEW.store AND product=NEW.product)+NEW.delta <
     (SELECT COALESCE(sum(qty),0) FROM auto_lab_active WHERE org=NEW.org AND store=NEW.store AND product=NEW.product)
 BEGIN SELECT RAISE(ABORT,'Reserva fictícia existente; confira disponibilidade sem prometer a mesma peça.'); END;
INSERT INTO meta VALUES('auto-reservation-lab','isolated-v1');
"""

def create_lab(path):
    path=Path(path)
    try:
        with path.open("xb"):pass
    except FileExistsError as exc:
        raise ValueError("Laboratório exige uma base nova. Nenhum banco existente foi alterado.") from exc
    db=core.Database(path);db.initialize(seed=False)
    with db.connect() as c:c.executescript("BEGIN IMMEDIATE;"+SCHEMA+"COMMIT;")
    return db

def _lab(c):
    row=c.execute("SELECT value FROM meta WHERE key='auto-reservation-lab'").fetchone()
    core.require(row and row[0]=="isolated-v1","Banco não é laboratório de reservas.")
def _reserved(c,db,pid):
    return c.execute("SELECT COALESCE(sum(qty),0) FROM auto_lab_active WHERE org=? AND store=? AND product=?",(*db.scope,pid)).fetchone()[0]
def _product(c,db,pid):
    p=db.product(c,pid)
    core.require(re.fullmatch(r"AUTO-DEMO-[0-9]{4}",p['sku']) and p['name']=="Peça fictícia "+p['sku'][-4:] and p['unit']=="un","Somente peça de teste identificada.")
    return p
def snapshot(db,pid):
    with db.connect() as c:
        c.execute("BEGIN");_lab(c);_product(c,db,pid);stock=db.stock(c,pid);reserved=_reserved(c,db,pid)
        return {"physicalMillis":stock,"reservedMillis":reserved,"availableMillis":stock-reserved}
def reserve(db,rid,data):
    def op(c,rid,d):
        _lab(c);core.require(set(d)=={"product","qtyMillis","orderCode"} and isinstance(d['orderCode'],str) and re.fullmatch(r"OS-[A-F0-9]{8}",d['orderCode']),"OS de teste inválida.")
        p=_product(c,db,d['product']);qty=core.integer(d['qtyMillis'],1000,100000);core.require(qty%1000==0,"Quantidade inteira em unidades.")
        core.require(db.stock(c,p['id'])-_reserved(c,db,p['id'])>=qty,"Sem disponibilidade confirmada para reservar.")
        core.require(not c.execute("SELECT 1 FROM auto_lab_active WHERE org=? AND store=? AND product=? AND os=?",(*db.scope,p['id'],d['orderCode'])).fetchone(),"A OS já tem reserva ativa dessa peça.")
        c.execute("INSERT INTO auto_lab_reservations VALUES(?,?,?,?,?,?,?)",(*db.scope,rid,p['id'],qty,d['orderCode'],core.now()))
        return {"reservation":rid,"status":"reserved","physicalMillis":db.stock(c,p['id']),"reservedMillis":_reserved(c,db,p['id'])}
    return db.command("auto_lab_reserve",rid,data,op)
def close_reservation(db,rid,data):
    def op(c,rid,d):
        _lab(c);core.require(set(d)=={"reservation","action"} and d['action'] in ("released","consumed"),"Ação inválida.")
        r=c.execute("SELECT * FROM auto_lab_active WHERE org=? AND store=? AND id=?",(*db.scope,core.request_id(d['reservation']))).fetchone()
        core.require(r,"Reserva inexistente, encerrada ou de outra loja.")
        _product(c,db,r['product'])
        if d['action']=="consumed":
            core.require(db.stock(c,r['product'])>=_reserved(c,db,r['product']),"Divergência física; confira a peça antes de confirmar consumo.")
            c.execute("INSERT INTO movements VALUES(?,?,?,?,?,?,?,?,?,?)",(*db.scope,rid,r['product'],-r['qty'],"auto_os_consumption",r['id'],1,"Consumo fictício OS",core.now()))
        c.execute("INSERT INTO auto_lab_reservation_closures VALUES(?,?,?,?,?,?)",(*db.scope,r['id'],rid,d['action'],core.now()))
        return {"reservation":r['id'],"status":d['action'],"physicalMillis":db.stock(c,r['product']),"reservedMillis":_reserved(c,db,r['product'])}
    return db.command("auto_lab_close",rid,data,op)
