// Refuse production, wrong database/role and absent marker before any command.
// Marker is a database sentinel, not an authentication credential.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hostPattern=/^ep-[a-z0-9-]+\.[a-z0-9-]+\.[a-z0-9-]+\.aws\.neon\.tech$/;
export function validateQaUrl({url,host,database,role,marker}){
 let u;
 try{u=new URL(url)}catch{throw Error('Banco de homologação não confirmado.')}
 if(!hostPattern.test(host)||u.hostname!==host||!['postgresql:','postgres:'].includes(u.protocol)||u.port&&u.port!=='5432'||decodeURIComponent(u.username)!==role||!u.password||u.pathname!=='/'+database||u.hash||[...u.searchParams.keys()].some(k=>!['sslmode','channel_binding','connect_timeout'].includes(k))||u.searchParams.has('sslmode')&&u.searchParams.get('sslmode')!=='require'||!uuid.test(marker))throw Error('Banco de homologação não confirmado.');
 return url;
}
export async function verifiedQuery({url,host,database,role,marker,connect,schema}){
 if(!['anna_commerce_guia_link','guia_commerce_link'].includes(schema))throw Error('Escopo inválido.');
 const sql=connect(validateQaUrl({url,host,database,role,marker}));
 const rows=await sql.query('SELECT '+schema+'.qa_verify($1::uuid) AS confirmed',[marker]);
 if(rows?.length!==1||rows[0]?.confirmed!==true)throw Error('Banco de homologação não confirmado.');
 return (query,args)=>sql.query(query,args);
}
