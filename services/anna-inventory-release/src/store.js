// PostgreSQL adapter. A non-owner, non-BYPASSRLS database role is required.
export async function openStore(env,context,operation,args={}){
 if(context.scope!=='organization')return {status:403,data:{error:'scope_not_supported'}};
 if(!env?.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless');
 const sql=neon(env.DATABASE_URL);
 const org=context.organizationId,actor=context.userId,role=context.role;
 const {id,asset,query='',limit=50,offset=0}=args;
 let statement;
 if(operation==='list')statement=sql`SELECT a.id,a.name,a.category,a.status,a.location,a.location_id,a.serial,a.patrimony,a.revision,a.updated_at,l.code AS public_code FROM inventory.assets a LEFT JOIN inventory.asset_labels l ON l.organization_id=a.organization_id AND l.asset_id=a.id WHERE a.organization_id=${org}::uuid AND (${query}='' OR strpos(lower(a.name),lower(${query}))>0 OR strpos(lower(a.patrimony),lower(${query}))>0 OR strpos(lower(a.serial),lower(${query}))>0 OR strpos(lower(a.location),lower(${query}))>0 OR strpos(lower(l.code),lower(${query}))>0) ORDER BY a.name,a.id LIMIT ${limit} OFFSET ${offset}`;
 else if(operation==='get')statement=sql`SELECT a.id,a.name,a.category,a.status,a.location,a.location_id,a.serial,a.patrimony,a.revision,a.updated_at,l.code AS public_code FROM inventory.assets a LEFT JOIN inventory.asset_labels l ON l.organization_id=a.organization_id AND l.asset_id=a.id WHERE a.organization_id=${org}::uuid AND a.id=${id}::uuid`;
 else if(operation==='create')statement=sql`INSERT INTO inventory.assets(organization_id,name,category,status,location,serial,patrimony) VALUES(${org}::uuid,${asset.name},${asset.category},${asset.status},${asset.location??''},${asset.serial??''},${asset.patrimony??''}) RETURNING id,name,category,status,location,location_id,serial,patrimony,revision,updated_at`;
 else if(operation==='update')statement=sql`UPDATE inventory.assets SET name=${asset.name},category=${asset.category},status=${asset.status},serial=${asset.serial??''},patrimony=${asset.patrimony??''},updated_at=now(),revision=revision+1 WHERE organization_id=${org}::uuid AND id=${id}::uuid AND revision=${asset.revision}::bigint AND (${context.canAdmin===true} OR status<>'retired') AND (${asset.location===undefined} OR location=${asset.location??''}) RETURNING id,name,category,status,location,location_id,serial,patrimony,revision,updated_at`;
 else return {status:400,data:{error:'invalid_operation'}};
 try{
 const [,rows]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${actor},true),set_config('inventory.actor_role',${role},true)`,statement]);
 if(operation==='list')return {status:200,data:{items:rows,limit,offset}};
 if(!rows.length)return {status:operation==='update'?409:404,data:{error:operation==='update'?'stale_or_missing':'not_found'}};
 return {status:operation==='create'?201:200,data:rows[0]};
 }catch(e){if(e?.code==='42501')return {status:403,data:{error:'admin_required'}};if(e?.code==='23514'){const k=['custody_open','retirement_pair_open','retirement_network_active'].find(x=>String(e.message).includes(x));if(k)return {status:409,data:{error:k}};}if(e?.code==='23505')return {status:409,data:{error:'duplicate_identifier'}};return {status:503,data:{error:'database_unavailable'}};}
}
