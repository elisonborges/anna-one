// Minimal normalized collection model, shared by browser and API.
const fields={
 browser:{platform:'text',logicalProcessors:'integer',memoryGiB:'number',screenWidth:'integer',screenHeight:'integer'},
 'portable-windows':{manufacturer:'text',model:'text',serial:'text',ramGiB:'number',processor:'text',cores:'integer',logicalProcessors:'integer',diskGiB:'number',os:'text',osVersion:'text',architecture:'text'},
 'infra-rc8':{os:'text',agentVersion:'text',programCount:'integer',freeDiskGiB:'number'}
};
const max={logicalProcessors:4096,cores:4096,memoryGiB:1048576,ramGiB:1048576,diskGiB:104857600,freeDiskGiB:104857600,screenWidth:32768,screenHeight:32768,programCount:300};
const isObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const validText=x=>typeof x==='string'&&x.trim().length>0&&x.length<=200&&!/[\x00-\x1f\x7f]/.test(x);
const realNumber=x=>typeof x==='number'&&Number.isFinite(x);
const round=x=>Math.round(x*100)/100;
export function validateTechnical(report,now=Date.now()){
 if(!isObject(report)||Object.keys(report).sort().join(',')!=='data,observedAt,source'||!Object.hasOwn(fields,report.source)||typeof report.observedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/.test(report.observedAt)||!isObject(report.data))return null;
 const stamp=Date.parse(report.observedAt);if(!Number.isFinite(stamp)||stamp<Date.UTC(2000,0,1)||stamp>now+300000)return null;
 const spec=fields[report.source],data={};
 for(const [k,v] of Object.entries(report.data)){
  if(!Object.hasOwn(spec,k))return null;
  if(spec[k]==='text'){if(!validText(v))return null;data[k]=v.trim();}
  else{if(!realNumber(v)||v<0||v>max[k]||(spec[k]==='integer'&&!Number.isSafeInteger(v)))return null;data[k]=round(v);}
 }
 if(!Object.keys(data).length)return null;
 if(report.source==='infra-rc8'&&!Object.hasOwn(data,'programCount')&&!Object.hasOwn(data,'freeDiskGiB'))return null;
 return {source:report.source,observedAt:new Date(stamp).toISOString(),data};
}
function entries(o){return Object.fromEntries(Object.entries(o).filter(([,v])=>v!==null&&v!==undefined&&v!==''));}
function number(x){return realNumber(x)&&x>=0?x:null;}
function str(x){return validText(x)?x.trim():null;}
function bytes(x){return number(x)!==null?round(x/1073741824):null;}
function sum(a,key){return Array.isArray(a)&&a.length&&a.every(x=>number(x?.[key])!==null)?a.reduce((n,x)=>n+x[key],0):null;}
export function browserTechnical(summary,now=Date.now()){
 return validateTechnical({source:'browser',observedAt:summary?.observedAt,data:entries({platform:str(summary?.platformHint),logicalProcessors:number(summary?.logicalProcessorsHint),memoryGiB:number(summary?.memoryGiBApprox),screenWidth:number(summary?.screenWidth),screenHeight:number(summary?.screenHeight)})},now);
}
export function portableTechnical(report,now=Date.now()){
 if(report?.schemaVersion!=='1.0'||report.source!=='portable-windows'||!isObject(report.hardware)||!isObject(report.operatingSystem))return null;
 const h=report.hardware,o=report.operatingSystem;
 return validateTechnical({source:'portable-windows',observedAt:report.observedAt,data:entries({manufacturer:str(h.manufacturer),model:str(h.model),serial:str(h.serial),ramGiB:bytes(h.ramBytes),processor:str(h.processors?.[0]?.name),cores:sum(h.processors,'cores'),logicalProcessors:sum(h.processors,'logicalProcessors'),diskGiB:bytes(sum(h.disks,'bytes')),os:str(o.name),osVersion:str(o.version),architecture:str(o.architecture)})},now);
}
// RC8 /api/status: filter locally. Computer name/lab are transient UI labels,
// never enter report data. Ignore all personal/network fields and program lists.
export function infraCandidates(raw,now=Date.now()){
 if(!isObject(raw)||!Array.isArray(raw.computers)||raw.computers.length>1000)return [];
 const result=[];
 for(const c of raw.computers){
  if(!isObject(c)||!validText(c.computerName)||!isObject(c.inventory))continue;
  const i=c.inventory,report=validateTechnical({source:'infra-rc8',observedAt:i.checkedAt,data:entries({os:str(c.os),agentVersion:str(c.agentVersion),programCount:number(i.programCount),freeDiskGiB:number(i.freeDiskGb)})},now);
  if(report)result.push({label:c.computerName.trim()+(validText(c.labName)?' · '+c.labName.trim():''),report});
 }
 return result;
}
export const technicalLabels={platform:'Plataforma aproximada',logicalProcessors:'Processadores lógicos',memoryGiB:'Memória aproximada (GiB)',screenWidth:'Largura de tela',screenHeight:'Altura de tela',manufacturer:'Fabricante',model:'Modelo',serial:'Número de série',ramGiB:'Memória RAM (GiB)',processor:'Processador',cores:'Núcleos',diskGiB:'Armazenamento total (GiB)',os:'Sistema operacional',osVersion:'Versão do sistema',architecture:'Arquitetura',agentVersion:'Versão do agente',programCount:'Programas contabilizados',freeDiskGiB:'Espaço livre no disco C: (GiB)'};
export const sourceLabels={browser:'Navegador (aproximado)','portable-windows':'Coletor Windows local','infra-rc8':'AnnA Infra RC8 (importação autorizada)'};
