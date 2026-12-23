const categories={application:"Módulo",database:"Banco",service:"Serviço",ai:"IA",local:"Local"};
const states={verified:"Verificado",historical:"Histórico",planned:"Planejado"};
export const categoryLabel=k=>categories[k]||"Outro";
export const stateLabel=k=>states[k]||"Não classificado";
export const normalize=value=>String(value??"").normalize("NFD").replace(/\p{M}/gu,"").toLocaleLowerCase("pt-BR").trim();
export function validateCatalog(data){
 if(!data||typeof data.catalog_version!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(data.updated_on)||!Array.isArray(data.systems)||!Array.isArray(data.connections))throw Error("Registro inválido");
 const ids=new Set(), links=new Set();
 for(const x of data.systems){if(!x||typeof x.id!=="string"||!x.id||ids.has(x.id)||typeof x.name!=="string"||!x.name||typeof x.notes!=="string"||!Object.hasOwn(categories,x.kind)||!Object.hasOwn(states,x.state))throw Error("Sistema inválido");ids.add(x.id)}
 for(const c of data.connections){if(!c||typeof c.id!=="string"||!c.id||links.has(c.id)||!ids.has(c.from)||!ids.has(c.to)||!Object.hasOwn(states,c.state)||typeof c.type!=="string"||typeof c.evidence!=="string"||typeof c.verified_operation!=="boolean")throw Error("Conexão inválida");links.add(c.id)}
 return data;
}
export async function loadCatalog(){const response=await fetch(new URL("./registry.json",import.meta.url),{cache:"no-store"});if(!response.ok)throw Error("Catálogo indisponível");return validateCatalog(await response.json())}
export function filterSystems(registry,{query="",category="",status=""}={}){
 const q=normalize(query);
 return registry.systems.filter(x=>(!category||categoryLabel(x.kind)===category)&&(!status||stateLabel(x.state)===status)&&normalize([x.name,x.notes,x.id,categoryLabel(x.kind),stateLabel(x.state)].join(" ")).includes(q))
}
