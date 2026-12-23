// P1: deterministic, category-configurable inventory quality, not device health.
export function inventoryScore(checks,weights={identity:30,location:20,physical:20,technical:20,responsible:10}){
 let applicable=0,confirmed=0;const missing=[];
 for(const [key,weight] of Object.entries(weights)){
 if(!Number.isFinite(weight)||weight<=0||checks[key]==='not_applicable')continue;
 applicable+=weight;if(checks[key]===true)confirmed+=weight;else missing.push(key);
 }
 return {score:applicable?Math.round(100*confirmed/applicable):null,missing};
}
export function classifyFreshness(observedAt,now=Date.now(),maxAgeDays=7){
 const stamp=typeof observedAt==='string'?Date.parse(observedAt):NaN;
 if(!Number.isFinite(stamp)||stamp>now)return 'unknown';
 return now-stamp<=maxAgeDays*86400000?'current':'stale';
}
export function smartGroups(asset,now=Date.now()){
 const groups=[];
 if(Number.isFinite(asset.ramGiB)&&asset.ramGiB<8)groups.push('low_ram');
 if(asset.storageType==='hdd')groups.push('mechanical_storage');
 if(classifyFreshness(asset.lastInventory,now)==='stale')groups.push('stale_inventory');
 const warranty=Date.parse(asset.warrantyEnd??'');
 if(Number.isFinite(warranty)&&warranty>=now&&warranty-now<=30*86400000)groups.push('warranty_expiring');
 return groups;
}
