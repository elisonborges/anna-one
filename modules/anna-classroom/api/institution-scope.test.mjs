import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scopeClassroomClient} from './institution-scope.mjs';
const A='10000000-0000-4000-8000-000000000001';
const B='10000000-0000-4000-8000-000000000002';
function fixture({failSql,failRollback=false}={}){
 const events=[];
 const raw={async query(sql,params){events.push([sql,params]);if(sql===failSql||failRollback&&sql==='ROLLBACK')throw new Error('simulated');return {rows:[{ok:true}]};},release(e){events.push(['release',e?.message]);}};
 return {events,raw};
}
test('ordinary query scopes on the same connection then commits before returning',async()=>{
 const f=fixture(),c=scopeClassroomClient(f.raw,A);
 assert.deepEqual((await c.query('SELECT example',[1])).rows,[{ok:true}]);
 assert.deepEqual(f.events.map(e=>e[0]),['BEGIN',"SELECT set_config('anna_classroom.institution_id', $1, true)",'SELECT example','COMMIT']);
 assert.deepEqual(f.events[1][1],[A]);await c.release();
});
test('explicit existing advisory-lock transaction stays atomic',async()=>{
 const f=fixture(),c=scopeClassroomClient(f.raw,A);
 await c.query('BEGIN');await c.query('SELECT lock');await c.query('INSERT example');await c.query('COMMIT');await c.release();
 assert.deepEqual(f.events.map(e=>e[0]),['BEGIN',"SELECT set_config('anna_classroom.institution_id', $1, true)",'SELECT lock','INSERT example','COMMIT','release']);
});
test('query failure rolls back and next request uses new institution',async()=>{
 const f=fixture({failSql:'bad'}),c=scopeClassroomClient(f.raw,A);
 await assert.rejects(c.query('bad'));assert.equal(f.events.at(-1)[0],'ROLLBACK');
 const c2=scopeClassroomClient(f.raw,B);await c2.query('SELECT other');
 assert.deepEqual(f.events.filter(e=>e[0].includes('set_config')).map(e=>e[1]),[[A],[B]]);
 await c2.release();
});
test('release rolls back an unfinished explicit transaction',async()=>{
 const f=fixture(),c=scopeClassroomClient(f.raw,A);await c.query('BEGIN');await c.release();
 assert.deepEqual(f.events.slice(-2).map(e=>e[0]),['ROLLBACK','release']);
});
test('a connection that cannot roll back is discarded, not pooled',async()=>{
 const f=fixture({failSql:'bad',failRollback:true}),c=scopeClassroomClient(f.raw,A);
 await assert.rejects(c.query('bad'));await assert.rejects(c.query('SELECT again'),/indisponível/);await c.release();
 assert.deepEqual(f.events.at(-1),['release','simulated']);
});
test('no malformed scope can reach the driver',()=>{const f=fixture();assert.throws(()=>scopeClassroomClient(f.raw,'bad'));assert.deepEqual(f.events,[]);});
