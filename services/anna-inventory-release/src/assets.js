import {openStore} from './store.js';
import {authorize} from './auth.js';
const statuses=new Set(['available','in_use','maintenance','stored','retired']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validateAsset(input){
 if(!input||typeof input!=='object'||Array.isArray(input))return null;
 const name=typeof input.name==='string'?input.name.trim():'',category=typeof input.category==='string'?input.category.trim():'',status=input.status??'available';
 if(!name||name.length>200||!category||category.length>100||!statuses.has(status))return null;
 const result={name,category,status};
 for(const field of ['location','serial','patrimony']){if(input[field]!==undefined){if(typeof input[field]!=='string'||input[field].length>200)return null;result[field]=input[field].trim();}}
 if(input.revision!==undefined){const n=Number(input.revision);if(!Number.isSafeInteger(n)||n<1)return null;result.revision=n;}
 return result;
}
export async function assets(request,env,json,authorizeFn=authorize,storeFn=openStore){
 const url=new URL(request.url),id=url.pathname.split('/')[4];
 const method=request.method,read=method==='GET';
 if(id&&!uuid.test(id))return json({error:'invalid_asset_id'},400);
 if(!(read||(!id&&method==='POST')||(id&&method==='PUT')))return json({error:'method_not_allowed'},405);
 const auth=await authorizeFn(request,env,read?'inventory.read':'inventory.write');
 if(auth.status!==200)return json({error:auth.error},auth.status);
 if(auth.context.scope!=='organization')return json({error:'scope_not_supported'},403);
 let asset;
 if(!read){try{const raw=await request.text();if(raw.length>16000)return json({error:'payload_too_large'},413);asset=validateAsset(JSON.parse(raw));}catch{return json({error:'invalid_json'},400)}if(!asset||(method==='PUT'&&!asset.revision))return json({error:'invalid_asset'},422);if(asset.status==='retired'&&!auth.context.canAdmin)return json({error:'admin_required'},403);}
 const query=(url.searchParams.get('q')??'').trim().slice(0,200);
 const limit=Math.min(100,Math.max(1,Number.parseInt(url.searchParams.get('limit')??'50',10)||50));
 const offset=Math.min(100000,Math.max(0,Number.parseInt(url.searchParams.get('offset')??'0',10)||0));
 try{const r=await storeFn(env,auth.context,read?(id?'get':'list'):id?'update':'create',{id,asset,query,limit,offset});return json(r.data,r.status);}catch{return json({error:'database_unavailable'},503);}
}
