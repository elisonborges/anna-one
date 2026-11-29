import test from 'node:test';
import assert from 'node:assert/strict';
import {validContract} from '../src/offers.js';
const id='11111111-1111-4111-8111-111111111111',b={customer_id:id,request_id:id,confirmed:true,quantity:2,coupon:'PROMO'};
test('contratação válida e rejeições',()=>{assert.equal(validContract(b),true);for(const x of [{...b,quantity:0},{...b,quantity:1.5},{...b,coupon:'bad code'},{...b,customer_id:'x'},{...b,confirmed:false}])assert.equal(validContract(x),false);});
