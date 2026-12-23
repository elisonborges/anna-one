// PostgreSQL adapter. A non-owner, non-BYPASSRLS database role is required.
export async function openStore(env,context,operation,args={}){
 if(context.scope!=='organization')return {status:403,data:{error:'scope_not_supported'}};
 if(!env?.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless');
 const sql=neon(env.DATABASE_URL);
 const org=context.organizationId,actor=context.userId,role=context.role;
 const {id,asset,query='',limit=50,offset=0}=args;
 let statement;
 if(operation==='list')statement=sql`SELECT id,name,category,status,location,location_id,serial,patrimony,revision,updated_at FROM inventory.assets WHERE organization_id=${org}::uuid AND (${query}='' OR strpos(lower(name),lower(${query}))>0 OR strpos(lower(patrimony),lower(${query}))>0 OR strpos(lower(serial),lower(${query}))>0 OR strpos(lower(location),lower(${query}))>0) ORDER BY name,id LIMIT ${limit} OFFSET ${offset}`;
 else if(operation==='get')statement=sql`SELECT id,name,category,status,location,location_id,serial,patrimony,revision,updated_at FROM inventory.assets WHERE organization_id=${org}::uuid AND id=${id}::uuid`;
 else if(operation==='create')statement=sql`INSERT INTO inventory.assets(organization_id,name,category,status,location,serial,patrimony) VALUES(${org}::uuid,${asset.name},${asset.category},${asset.status},${asset.location??''},${asset.serial??''},${asset.patrimony??''}) RETURNING id,name,category,status,location,location_id,serial,patrimony,revision,updated_at`;
 else if(operation==='update')statement=sql`UPDATE inventory.assets SET name=${asset.name},category=${asset.category},status=${asset.status},serial=${asset.serial??''},patrimony=${asset.patrimony??''},updated_at=now(),revision=revision+1 WHERE organization_id=${org}::uuid AND id=${id}::uuid AND revision=${asset.revision}::bigint AND (${context.canAdmin===true} OR status<>'retired') AND (${asset.location===undefined} OR location=${asset.location??''}) RETURNING id,name,category,status,location,location_id,serial,patrimony,revision,updated_at`;
 else return {status:400,data:{error:'invalid_operation'}};
 try{
 const [,rows]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${actor},true),set_config('inventory.actor_role',${role},true)`,statement]);
 if(operation==='list')return {status:200,data:{items:rows,limit,offset}};
 if(!rows.length)return {status:operation==='update'?409:404,data:{error:operation==='update'?'stale_or_missing':'not_found'}};
 return {status:operation==='create'?201:200,data:rows[0]};
 }catch(e){if(e?.code==='42501')return {status:403,data:{error:'admin_required'}};if(e?.code==='23505')return {status:409,data:{error:'duplicate_identifier'}};return {status:503,data:{error:'database_unavailable'}};}
}
