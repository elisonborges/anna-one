"""Generate synthetic Python-signed summaries for one cloud homologation run.
No existing database, real customer or private key is read/exported.
"""
import json,pathlib,sys,tempfile,uuid
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from core import Database,local_today
from sync_lab import Queue,new_lab_key,public_key,canonical

def main():
    suffix=uuid.uuid4().hex[:10];day=local_today().isoformat();collector_key=new_lab_key()
    with tempfile.TemporaryDirectory() as folder:
        root=pathlib.Path(folder);units=[]
        for i,(org,store) in enumerate(((f'lab-cloud-a-{suffix}','lab-loja-1'),(f'lab-cloud-a-{suffix}','lab-loja-2'),(f'lab-cloud-b-{suffix}','lab-loja-1'))):
            db=Database(root/f'unit-{i}.sqlite',org,store);db.initialize(seed=True);key=new_lab_key();q=Queue(root/f'queue-{i}.sqlite',db,key,public_key(collector_key));p=db.catalog('7890003')[0];shift=db.open(str(uuid.uuid4()),{'opening':0})['shift']
            def sale(qty):
                total=p['price']*qty//1000;db.sale(str(uuid.uuid4()),{'shift':shift,'items':[{'id':p['id'],'qty':qty,'revision':p['revision']}],'payments':[{'method':'dinheiro','amount':total}],'cashReceived':total})
            sale((i+1)*1000);old=q.prepare(day);sale(1000);new=q.prepare(day)
            units.append({'org':org,'store':store,'instance':db.state()['instance'],'publicKeyHex':public_key(key).hex(),'old':old,'new':new})
        print(canonical({'synthetic':True,'day':day,'units':units}).decode())
if __name__=='__main__':main()
