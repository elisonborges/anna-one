"""Capacity planning calculator. No provider connection, writes or billing actions.
HTTP response bytes are a proxy ONLY, not Neon billable egress."""
import argparse,json
def assess(users,days,requests,avg_db_bytes,active_hours,mean_cu,storage_bytes,objects_bytes,other_egress=0,other_requests=0):
    if users<0 or days<1 or not 0<=active_hours<=24 or not .25<=mean_cu<=2 or min(requests,avg_db_bytes,storage_bytes,objects_bytes,other_egress,other_requests)<0:raise ValueError("Parâmetros inválidos")
    def metric(used,cap):
        pct=100*used/cap
        return {"estimated":round(used,2),"limit":cap,"percent":round(pct,2),"status":"critical" if pct>=95 else "high" if pct>=85 else "warning" if pct>=70 else "within"}
    return {"assumptions":{"egress":"bytes médios de saída do banco informados pelo operador; não usar JSON HTTP como medição de faturamento","shared_usage":"incluir consumo de outros módulos e acessos fora do horário letivo"},
        "daily_worker_requests":metric(users*requests+other_requests,100000),
        "monthly_neon_transfer_bytes":metric(users*days*requests*avg_db_bytes+other_egress,5000000000),
        "monthly_neon_cu_hours":metric(days*active_hours*mean_cu,100),
        "database_bytes":metric(storage_bytes,1073741824),
        "managed_storage_bytes":metric(objects_bytes,8000000000)}
def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name,typ,default in [("users",int,500),("days",int,22),("requests",float,20),("avg-db-bytes",float,5000),("active-hours",float,8),("mean-cu",float,.25),("storage-bytes",int,0),("objects-bytes",int,0),("other-egress",int,0),("other-requests",int,0)]:
        p.add_argument("--"+name,type=typ,default=default)
    a=p.parse_args();print(json.dumps(assess(a.users,a.days,a.requests,a.avg_db_bytes,a.active_hours,a.mean_cu,a.storage_bytes,a.objects_bytes,a.other_egress,a.other_requests),indent=2,ensure_ascii=False))
if __name__=="__main__":main()
