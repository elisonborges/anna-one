import test from "node:test";
import assert from "node:assert/strict";
import {editorialAIProvider,validateEditorialSuggestion,suggestEditorialText} from "../src/agenda-editorial-ai.js";
const env={AGENDA_AI_ENABLED:"true",AGENDA_AI_API_KEY:"fictitious",AGENDA_AI_MODEL:"fixture"};
const source={classContent:"Os aluno devem ler páginas 12 e 13. Não copiar. https://example.invalid/a",classActivity:"",homeActivity:""};
const good={...source,classContent:"Os alunos devem ler páginas 12 e 13. Não copiar. https://example.invalid/a"};
const limits={classContent:12000,classActivity:12000,homeActivity:12000};
test("preserva referencias, negações, campos e tipos",()=>{
 assert.deepEqual(validateEditorialSuggestion(source,good,limits),good);
 for(const bad of [{...good,classContent:good.classContent.replace("12","21")},{...good,classContent:good.classContent.replace("Não ","")},{...good,classContent:good.classContent.replace("/a","/b")},{...good,classActivity:"Inventado"},{...good,extra:"x"},{...good,homeActivity:[]},{...good,classContent:"x".repeat(12001)}])assert.equal(validateEditorialSuggestion(source,bad,limits),null);
});
test("configuração fechada: sem chave, sem ativação ou provedor desconhecido, nenhuma chamada",async()=>{
 for(const e of [{...env,AGENDA_AI_ENABLED:"false"},{...env,AGENDA_AI_API_KEY:""},{...env,AGENDA_AI_PROVIDER:"https://example.invalid"},{...env,AGENDA_AI_PROVIDER:"__proto__"}]){
  assert.equal(editorialAIProvider(e),null);
  const result=await suggestEditorialText(e,source,limits,()=>{throw Error("não chamar")});assert.equal(result.status,503)
 }
});
test("provedores permitidos, sem redirects ou aprovação automática",async()=>{
 for(const [provider,url,key] of [["openai","https://api.openai.com/v1/chat/completions","max_completion_tokens"],["groq","https://api.groq.com/openai/v1/chat/completions","max_completion_tokens"]]){
  const r=await suggestEditorialText({...env,AGENDA_AI_PROVIDER:provider},source,limits,async(u,o)=>{
   assert.equal(u,url);assert.equal(o.redirect,"manual");assert.ok(o.signal);const req=JSON.parse(o.body);assert.equal(req[key],6000);assert.deepEqual(JSON.parse(req.messages[1].content),source);
   return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(good)}}]})};
  });assert.equal(r.status,200);assert.equal(r.requires_human_review,true);assert.deepEqual(r.suggestion,good);
 }
});
test("erro de provedor ou sugestão insegura nunca modifica dados",async()=>{
 assert.equal((await suggestEditorialText(env,source,limits,async()=>({ok:false}))).status,502);
 assert.equal((await suggestEditorialText(env,source,limits,async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({...good,classContent:"Alterado"})}}]})}))).status,422);
});
