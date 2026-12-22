/**
 * Neon Managed Auth: JWT assinado por EdDSA (Ed25519).
 * O token de getSession().data.session.token é opaco: NÃO utilizá-lo aqui.
 * Obter JWT com auth.token()/getJWTToken() conforme versão do SDK validada.
 * O Worker NÃO aceita requisições administrativas antes de haver autorização SQL.
 */
const invalid = (stage = "invalid") => { const e = new Error("Credencial inválida"); e.stage = stage; throw e; };
function decodeBase64Url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) invalid();
  const str = atob(value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "="));
  return Uint8Array.from(str, c => c.charCodeAt(0));
}
function parsePart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}
// Opt-in for Agenda: cache only public signature keys, never JWTs, sessions or
// permissions. A cold/expired key set is fetched once per isolate; no stale fallback.
const publicKeySets=new Map(),KEY_TTL_MS=30000,UNKNOWN_REFRESH_MS=5000;
async function readPublicKeys(jwksUrl){
 let response;try{response=await fetch(jwksUrl.toString(),{redirect:"follow"})}catch{invalid("jwks_network")}
 if(new URL(response.url).origin!==jwksUrl.origin)invalid("jwks_redirect_origin");
 if(!response.ok)invalid("jwks");
 let jwks;try{jwks=await response.json()}catch{invalid("jwks_json")}
 if(!jwks||!Array.isArray(jwks.keys))invalid("jwks");
 return jwks;
}
function matchingKeys(jwks,kid){return jwks.keys.filter(k=>k.kid===kid&&k.kty==="OKP"&&k.crv==="Ed25519"&&(!k.alg||k.alg==="EdDSA")&&(!k.use||k.use==="sig")&&typeof k.x==="string")}
async function importPublicKey(jwk){try{return await crypto.subtle.importKey("jwk",jwk,"Ed25519",false,["verify"])}catch{invalid("key_import")}}
async function cachedPublicKey(jwksUrl,issuer,kid){
 const id=issuer+"\n"+jwksUrl.toString();
 let entry=publicKeySets.get(id);
 const begin=()=>{
  const state={expires:0,loadedAt:0,imports:new Map(),inflight:null};
  publicKeySets.set(id,state);
  if(publicKeySets.size>8)for(const k of publicKeySets.keys()){if(k!==id){publicKeySets.delete(k);break}}
  state.inflight=readPublicKeys(jwksUrl).then(jwks=>{state.jwks=jwks;state.loadedAt=Date.now();state.expires=state.loadedAt+KEY_TTL_MS;state.inflight=null;return state}).catch(e=>{if(publicKeySets.get(id)===state)publicKeySets.delete(id);throw e});
  return state;
 };
 if(!entry||(!entry.inflight&&entry.expires<=Date.now()))entry=begin();
 if(entry.inflight)entry=await entry.inflight;
 let keys=matchingKeys(entry.jwks,kid);
 // A new key ID can appear during rotation. Rate-limit refreshes on unknown IDs.
 if(keys.length!==1&&Date.now()-entry.loadedAt>=UNKNOWN_REFRESH_MS){
  const current=publicKeySets.get(id);
  entry=current&&current!==entry?current:begin();
  if(entry.inflight)entry=await entry.inflight;
  keys=matchingKeys(entry.jwks,kid);
 }
 if(keys.length!==1)invalid("key");
 if(!entry.imports.has(kid))entry.imports.set(kid,importPublicKey(keys[0]));
 return await entry.imports.get(kid);
}
export async function verifyBearer(request, env, {cachePublicKeys=false}={}) {
  if (!env.AUTH_ISSUER || !env.AUTH_JWKS_URL) {
    invalid("config");
  }
  const jwksUrl = new URL(env.AUTH_JWKS_URL);
  if (jwksUrl.protocol !== "https:" || jwksUrl.username || jwksUrl.password ||
      jwksUrl.search || jwksUrl.hash) invalid("config");
  const match = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(request.headers.get("Authorization") || "");
  if (!match || match[1].length > 8192) invalid("bearer");
  const parts = match[1].split(".");
  if (parts.length !== 3) invalid("format");
  let header, claims;
  try { header = parsePart(parts[0]); claims = parsePart(parts[1]); } catch { invalid("format"); }
  if (header.alg !== "EdDSA" || typeof header.kid !== "string" || !header.kid ||
      header.crit || header.jwk || header.jku) invalid("header");
  const aud = typeof claims.aud === "string" ? [claims.aud] : claims.aud;
  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== env.AUTH_ISSUER) invalid("claims_issuer");
  if (env.AUTH_AUDIENCE && (!Array.isArray(aud) || !aud.includes(env.AUTH_AUDIENCE))) invalid("claims_audience");
  if (typeof claims.sub !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claims.sub)) invalid("claims_subject");
  if (!Number.isInteger(claims.exp) || claims.exp <= now) invalid("claims_expiration");
  if (!Number.isInteger(claims.iat) || claims.iat > now + 30) invalid("claims_issued_at");
  if (claims.exp - claims.iat > 900) invalid("claims_lifetime");
  if (claims.nbf !== undefined && (!Number.isInteger(claims.nbf) || claims.nbf > now + 30)) invalid("claims_not_before");
  let key;
  if(cachePublicKeys)key=await cachedPublicKey(jwksUrl,env.AUTH_ISSUER,header.kid);
  else{
   const keys=matchingKeys(await readPublicKeys(jwksUrl),header.kid);
   if(keys.length!==1)invalid("key");
   key=await importPublicKey(keys[0]);
  }
  let verified;
  try {
    verified = await crypto.subtle.verify("Ed25519", key, decodeBase64Url(parts[2]),
      new TextEncoder().encode(parts[0] + "." + parts[1]));
  } catch { invalid("signature_runtime"); }
  if (!verified) invalid("signature");
  return { userId: claims.sub };
}
