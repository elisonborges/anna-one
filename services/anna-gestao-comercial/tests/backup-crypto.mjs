import test from 'node:test'
import assert from 'node:assert/strict'
import {createEncryptedBackup,decryptBackup} from '../web/backup.mjs'
const bytes=new TextEncoder().encode('fixture-only: vendas, caixa e histórico fictícios')
test('duas chaves independentes recuperam a mesma cópia exata',async()=>{
 const r=await createEncryptedBackup(bytes,'sqlite')
 assert.notEqual(r.keys[0],r.keys[1])
 assert.equal(r.keys.length,2)
 const rawFile=new Uint8Array(await r.blob.arrayBuffer())
 assert(!new TextDecoder().decode(rawFile).includes('fixture-only:'))
 for(const key of r.keys){const d=await decryptBackup(r.blob,key,'sqlite');assert.deepEqual(d.raw,bytes)}
 const r2=await createEncryptedBackup(bytes,'sqlite');assert.notDeepEqual(r2.keys,r.keys)
 await assert.rejects(decryptBackup(r.blob,r2.keys[0],'sqlite'),/Chave incorreta/)
})
test('bloqueia formato de demonstração, adulteração e arquivo truncado',async()=>{
 const r=await createEncryptedBackup(bytes,'demo-json')
 await assert.rejects(decryptBackup(r.blob,r.keys[0],'sqlite'),/intercambiáveis/)
 const raw=new Uint8Array(await r.blob.arrayBuffer());raw[raw.length-1]^=1
 await assert.rejects(decryptBackup(new Blob([raw]),r.keys[0],'demo-json'),/danificada/)
 await assert.rejects(decryptBackup(r.blob.slice(0,40),r.keys[0],'demo-json'))
 await assert.rejects(decryptBackup(r.blob,'chave-curta','demo-json'),/chaves/)
})
