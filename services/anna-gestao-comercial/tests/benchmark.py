"""Synthetic smoke benchmark; not acceptance for weak physical hardware."""
import pathlib,sys,tempfile,time,uuid,statistics
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from core import Database,now
with tempfile.TemporaryDirectory() as d:
    db=Database(pathlib.Path(d)/'bench.sqlite');db.initialize(seed=True)
    with db.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        c.executemany('INSERT INTO products VALUES(?,?,?,?,?,?,?,?,1)',((*db.scope,f'bench-{i}',f'B{i:05d}',f'Produto fictício {i}',100,200,1) for i in range(20000)))
        c.commit()
    times=[]
    for i in range(100):
        t=time.perf_counter();res=db.catalog(f'B{i*197:05d}');times.append((time.perf_counter()-t)*1000);assert len(res)==1
    shift=db.open(str(uuid.uuid4()),{'opening':0})['shift'];p=db.catalog('7890003')[0]
    t=time.perf_counter()
    for _ in range(1000):
        result=db.sale(str(uuid.uuid4()),{'shift':shift,'items':[{'id':p['id'],'qty':1000,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':250}],'cashReceived':250})
    elapsed=time.perf_counter()-t
    r=db.close(str(uuid.uuid4()),{'shift':shift,'counted':250000});assert r['sales']==1000 and r['difference']==0 and db.catalog('7890003')[0]['stock']==-1000000
    print(f'Catálogo: 20003 itens | 100 buscas P95 {sorted(times)[94]:.1f} ms | 1000 vendas {elapsed:.2f} s | caixa R$ 2500,00 | saldo -1000 | diferença zero.')
