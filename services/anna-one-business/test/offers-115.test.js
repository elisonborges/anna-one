import test from 'node:test';
import assert from 'node:assert/strict';
import {validOffer,validPromotion,validRevocation} from '../src/offers.js';
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const base={confirmed:true,request_id:id,seller_id:id,list_id:id,code:'DISPLAY-1',name:'Display',kind:'plan',scope_unit:'screen',min_quantity:1,max_quantity:10,valid_from:'2026-12-01',valid_until:'2027-12-01',discount_bp:1000,items:[{item_id:id,price_from:'2026-11-01',quantity:1,module_id:null}]};
test('planos e combos',()=>{assert.equal(validOffer(base),true);assert.equal(validOffer({...base,kind:'bundle'}),false);assert.equal(validOffer({...base,kind:'bundle',items:[...base.items,{...base.items[0],item_id:other}]}),true);});
test('rejeita dados inválidos',()=>{for(const b of [{...base,kind:'bundle',items:[...base.items,...base.items]},{...base,valid_from:'2026-02-30'},{...base,max_quantity:0},{...base,discount_bp:10001},{...base,confirmed:false},{...base,items:[{...base.items[0],quantity:1.2}]},{...base,items:[{item_id:42}]}])assert.equal(validOffer(b),false);});
test('cupons e cortesias',()=>{const p={...base,kind:'coupon',reason:'Ação comercial'};assert.equal(validPromotion(p),true);assert.equal(validPromotion({...p,kind:'courtesy'}),false);assert.equal(validPromotion({...p,kind:'courtesy',discount_bp:10000}),true);assert.equal(validRevocation(p),true);assert.equal(validRevocation({...p,reason:''}),false);});
