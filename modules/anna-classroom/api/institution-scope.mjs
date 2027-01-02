// Each statement or explicit transaction is bound to the verified request's
// institution. PostgreSQL clears SET LOCAL on COMMIT/ROLLBACK; pool reuse
// cannot retain another request's scope. Existing route/actor checks remain.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function scopeClassroomClient(raw,institutionId){
 if(typeof institutionId!=='string'||!UUID.test(institutionId))throw new TypeError('Instituição inválida');
 let active=false,released=false,broken=null;
 async function rollback(){
  if(!active)return;
  try{await raw.query('ROLLBACK');}
  catch(e){broken=e;throw e;}
  finally{active=false;}
 }
 async function begin(){
  if(active)throw new Error('Transação institucional já aberta');
  try{
   await raw.query('BEGIN');
   active=true;
   await raw.query("SELECT set_config('anna_classroom.institution_id', $1, true)",[institutionId]);
  }catch(e){
   if(active){try{await rollback();}catch{}}
   else broken=e;
   throw e;
  }
 }
 async function commit(){
  if(!active)throw new Error('Transação institucional inexistente');
  try{const result=await raw.query('COMMIT');active=false;return result;}
  catch(e){try{await rollback();}catch{}throw e;}
 }
 return {
  async query(sql,params){
   if(released||broken)throw new Error('Conexão institucional indisponível');
   if(typeof sql!=='string')throw new TypeError('Consulta inválida');
   const command=sql.trim().toUpperCase();
   if(command==='BEGIN'){await begin();return;}
   if(command==='COMMIT')return commit();
   if(command==='ROLLBACK')return rollback();
   if(active)return raw.query(sql,params);
   await begin();
   try{const result=await raw.query(sql,params);await commit();return result;}
   catch(e){try{await rollback();}catch{}throw e;}
  },
  async release(){
   if(released)return;released=true;
   try{await rollback();}catch{}
   raw.release(broken||undefined);
  }
 };
}
