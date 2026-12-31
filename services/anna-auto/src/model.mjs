import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
export const PROFILES=['workshop','parts','tire','mixed','fleet'],TYPES=['car','motorcycle','utility','truck','other'],CATEGORIES=['evaluation','preventive','tires','electrical','parts','other'];
export class AutoError extends Error{constructor(status,message){super(message);this.status=status}}
export const fail=(s,m)=>{throw new AutoError(s,m)};
export const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
export const int=(n,a,b)=>Number.isInteger(n)&&n>=a&&n<=b;
const str=(x,n)=>typeof x==='string'&&x===x.trim()&&x.length>0&&x.length<=n;
export const dateValid=s=>typeof s==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;
export const civil=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
export function validate(type,p,clock=()=>new Date()){
 if(!isUuid(p?.id))fail(400,'Identificação inválida.');
 if(type==='unit'){if(!exact(p,'boxes,id,name,profile')||!str(p.name,80)||!/fictícia/i.test(p.name)||!PROFILES.includes(p.profile)||!int(p.boxes,1,8))fail(400,'Informe estabelecimento fictício, perfil e 1 a 8 boxes.');return p;}
 if(!isUuid(p?.unitId))fail(400,'Selecione estabelecimento fictício.');
 if(type==='activate'){if(!exact(p,'active,id,unitId,version')||p.id!==p.unitId||typeof p.active!=='boolean'||!int(p.version,1,2147483645))fail(400,'Confira versão.');}
 else if(type==='customer'){if(!exact(p,'id,kind,label,unitId')||!str(p.label,80)||!/^Cliente fictício [0-9]{1,8}$/i.test(p.label)||!['person','company','public_body'].includes(p.kind))fail(400,'Use Cliente fictício seguido de um número; não informe dados pessoais.');}
 else if(type==='fleet'){if(!exact(p,'costCenter,customerId,id,label,unitId')||!isUuid(p.customerId)||!/^Frota fictícia [0-9]{1,8}$/i.test(p.label)||!/^CC-[0-9]{1,8}$/.test(p.costCenter))fail(400,'Use frota e centro de custo fictícios.');}
 else if(type==='vehicle'){if(!exact(p,'brand,customerId,fleetId,id,model,modelYear,odometer,plate,unitId,vehicleType')||!isUuid(p.customerId)||(p.fleetId!==null&&!isUuid(p.fleetId))||!/^TESTE-[0-9]{4}$/.test(p.plate)||!TYPES.includes(p.vehicleType)||!str(p.brand,50)||!str(p.model,60)||!int(p.modelYear,1900,2100)||!int(p.odometer,0,3000000))fail(400,'Confira veículo fictício, referência TESTE-0000, ano e km.');}
 else if(type==='appointment'){if(!exact(p,'box,category,day,end,id,start,unitId,vehicleId')||!isUuid(p.vehicleId)||!dateValid(p.day)||!int(p.box,1,8)||!int(p.start,480,1050)||!int(p.end,510,1080)||p.end-p.start<30||p.end-p.start>180||p.start%15||p.end%15||!CATEGORIES.includes(p.category))fail(400,'Informe dia, box e horário entre 8h e 18h, intervalos de 15 min.');const distance=(Date.parse(p.day+'T12:00:00Z')-Date.parse(civil(clock())+'T12:00:00Z'))/86400000;if(distance<0||distance>30)fail(400,'Agende dentro dos próximos 30 dias.');}
 else if(type==='cancel'){if(!exact(p,'id,unitId,version')||!int(p.version,1,2147483645))fail(400,'Confira agendamento.');}
 else if(type==='intake'){if(!exact(p,'appointmentId,category,checklist,id,odometer,unitId,vehicleId')||!isUuid(p.vehicleId)||(p.appointmentId!==null&&!isUuid(p.appointmentId))||!CATEGORIES.includes(p.category)||!int(p.odometer,0,3000000)||!exact(p.checklist,'accessoriesDeclared,conditionRecorded,identificationChecked')||Object.values(p.checklist).some(x=>typeof x!=='boolean')||!p.checklist.identificationChecked)fail(400,'Confira identificação, registro de entrada e quilometragem.');}
 else fail(404,'Operação indisponível.');
 return p;
}
