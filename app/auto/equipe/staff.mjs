import {CENTRAL_AUTH,bounded} from '../../identity-flow-policy.mjs?v=3.0';
import {sessionActor,freshSdkToken,createBoundCredential,watchSession} from '../../master-session-binding.mjs?v=1.0';
import {renderProfile} from '../profile-ui.mjs?v=021';
import {renderOperations} from './operations.mjs?v=021';
const $=id=>document.getElementById(id),API='https://anna-auto.elisonborg.workers.dev/v1/staff/';
let credential,busy=false,epoch=0,pending=null,pendingKey=null;
function savePending(value){pending=value;try{if(pendingKey)value?sessionStorage.setItem(pendingKey,JSON.stringify(value)):sessionStorage.removeItem(pendingKey)}catch{}}
function clear(msg){epoch++;pending=null;$('staff-result').replaceChildren();$('staff-status').textContent=msg||'Sessão encerrada.';$('staff-login').hidden=false;$('staff-refresh').hidden=true;$('staff-retry').hidden=true;}
async function load(){if(busy)return;busy=true;const e=epoch;$('staff-result').replaceChildren();$('staff-status').textContent='Confirmando acesso…';$('staff-refresh').disabled=true;try{const token=await credential.get(),r=await fetch(API+'workspace',{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});if(r.status===401){credential.invalidate();return}const d=await r.json();if(!r.ok)throw Error(d.error||'Consulta indisponível.');await credential.get();if(epoch!==e)return;if(d.publicAccess!==false||d.pilot!==true||d.preview!==false||!d.data||(!d.operationsEnabled&&(d.readOnly!==true||d.staffWrites!==false))||(d.operationsEnabled&&(d.staffWrites!==(d.role!=='cashier')||d.readOnly!==(d.role==='cashier'))))throw Error('Acesso não confirmado.');renderProfile($('staff-result'),d);if(d.operationsEnabled===true)renderOperations($('staff-result'),d,submit,download);$('staff-status').textContent=d.operationsEnabled?'Área de trabalho fictícia liberada.':'Consulta atualizada.';$('staff-login').hidden=true;$('staff-refresh').hidden=false;}catch(x){if(e===epoch){$('staff-result').replaceChildren();$('staff-status').textContent=x.message;}}finally{busy=false;$('staff-refresh').disabled=false;}}
async function submit(path,p){
 if(busy)return;if(pending){$('staff-status').textContent='Há uma operação sem confirmação. Use Repetir para conferir a mesma solicitação.';return;}
 savePending({path,p});await retry();
}
async function retry(){
 if(busy||!pending)return;busy=true;const e=epoch;const {path,p}=pending;
 $('staff-status').textContent='Enviando operação…';
 try{const token=await credential.get(),r=await fetch(API+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(p),redirect:'error',signal:AbortSignal.timeout(15000)});if(r.status===401){credential.invalidate();return}const d=await r.json();await credential.get();if(e!==epoch)return;
 if(r.ok&&d.saved===true){savePending(null);$('staff-retry').hidden=true;busy=false;await load();return}
 if(r.status<500){savePending(null);$('staff-retry').hidden=true;throw Error(d.error||'Operação recusada. Atualize e confira.')}
 throw Error('Não foi possível confirmar. Repita a mesma solicitação.');
 }catch(x){if(e===epoch){$('staff-status').textContent=x.message;$('staff-retry').hidden=!pending;}}finally{busy=false;}}
async function download(id){
 if(busy||pending)return;busy=true;const e=epoch;try{const token=await credential.get(),r=await fetch(API+'financial-draft?intake='+encodeURIComponent(id),{headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)}),d=await r.json();await credential.get();if(e!==epoch)return;if(!r.ok||d.canPost!==false||d.financialDraft?.status!=='draft_only')throw Error(d.error||'Rascunho não confirmado.');const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(d.financialDraft)],{type:'application/json'}));a.href=url;a.download='rascunho-'+d.financialDraft.orderCode+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);$('staff-status').textContent='Rascunho baixado, sem cobrança.';}catch(x){if(e===epoch)$('staff-status').textContent=x.message}finally{busy=false;}}
$('staff-retry').onclick=retry;
$('staff-refresh').onclick=()=>{if(!pending)load();else $('staff-status').textContent='Repita a solicitação pendente antes de atualizar.';};
try{const {createAuthClient}=await bounded(import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle'));const auth=createAuthClient(CENTRAL_AUTH),actor=sessionActor(await bounded(auth.getSession()));if(!actor)throw Error('Entre pelo Portal AnnA One.');credential=createBoundCredential({expectedSubject:actor.id,read:()=>freshSdkToken(auth,actor),onInvalidate:clear});watchSession(credential);pendingKey='anna-auto-staff-pending:'+actor.id;try{pending=JSON.parse(sessionStorage.getItem(pendingKey)||'null')}catch{}await load();if(pending){$('staff-retry').hidden=false;$('staff-status').textContent='Há uma operação anterior sem confirmação. Repita a mesma solicitação.';}}catch(x){clear(x.message)}
