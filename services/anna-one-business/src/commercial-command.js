export async function commercialCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_commercial_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo comercial não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function contractCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_contract_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo contratual não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function financialCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_financial_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo financeiro não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function supplyCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_supply_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo de suprimentos não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function fiscalCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_fiscal_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo fiscal/documental não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function managementCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_management_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo gerencial não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function personnelCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_personnel_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo de RH ou folha não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function workopsCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_workops_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo operacional não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function advancedCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_advanced_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo operacional não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function portalCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_portal_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo do portal não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function marketingCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_marketing_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo de marketing não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused},result.reused||!created?200:201);
}

export async function fiscalPreparationCommand({execute,sql,tenant,user,fail,send},kind,id,payload,created=false){
 const r=await execute(sql,tenant,user,'SELECT item,reused FROM business.run_tax_preparation_command($1,$2::uuid,$3::jsonb)',[kind,id,JSON.stringify(payload)],true);
 const result=r.rows[0];
 if(!result?.item||typeof result.item!=='object'||Array.isArray(result.item)||typeof result.reused!=='boolean')fail(503,'Recibo fiscal não confirmado. Consulte os registros antes de repetir.');
 return send({item:result.item,reused:result.reused,official_calculation:false,official_issuance:false},result.reused||!created?200:201);
}
