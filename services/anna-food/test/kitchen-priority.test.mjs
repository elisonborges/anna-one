import {test} from 'node:test';import assert from 'node:assert/strict';
import {dueAt,planning,sortKitchen,stationLines,preparationFields} from '../../../shared/food-kitchen.mjs';
const create=(code,createdAt,items,extra={})=>({code,createdAt,status:'received',quote:{items,...extra}});
test('prioriza meta de preparo, horário agendado, setores e itens legados',()=>{
 const a=create('LONG','2027-01-05T15:00:00Z',[{station:'kitchen',prepMinutes:35},{station:'drinks',prepMinutes:5}]),b=create('FAST','2027-01-05T15:10:00Z',[{station:'drinks',prepMinutes:5}]),c=create('SCHED','2027-01-05T14:00:00Z',[{station:'desserts',prepMinutes:10}],{scheduledFor:{date:'2027-01-05',time:'12:20'}});
 const now=Date.parse('2027-01-05T15:16:00Z');assert.deepEqual(sortKitchen([a,c,b]).map(x=>x.code),['FAST','SCHED','LONG']);assert.equal(planning(b,now).state,'late');assert.equal(planning(c,now).state,'urgent');assert.equal(planning(a,now).lead,35);assert.equal(stationLines(a,'drinks').length,1);assert.deepEqual(sortKitchen([a,b,c],'desserts').map(x=>x.code),['SCHED']);assert.equal(dueAt(create('OLD','2027-01-05T15:00:00Z',[{}])),Date.parse('2027-01-05T15:20:00Z'));assert.equal(planning({...a,status:'preparing',preparingAt:'2027-01-05T15:06:00Z'},now).preparing,10);assert.equal(planning({...b,status:'ready'},now).state,'finished');
 assert.throws(()=>preparationFields({station:'x'}));assert.throws(()=>preparationFields({prepMinutes:0}));assert.deepEqual(preparationFields({}),{});
});
