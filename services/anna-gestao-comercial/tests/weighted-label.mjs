import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultWeightLabel,validateWeightLabel,ean13CheckDigit,decodeWeightLabel} from '../web/weighted-label.mjs';
const ean=s=>s+ean13CheckDigit(s);
test('configuração explícita, divisões e zeros à esquerda',()=>{
 const p={...defaultWeightLabel(),enabled:true};
 assert.deepEqual(decodeWeightLabel(ean('230000010750'),p),{sku:'000001',grams:750});
 assert.deepEqual(decodeWeightLabel(ean('200123004250'),{...p,prefix:'20',pluLength:4,gramsPerUnit:10}),{sku:'0123',grams:42500});
 assert.deepEqual(decodeWeightLabel(ean('250012300045'),{...p,prefix:'25',pluLength:5,gramsPerUnit:100}),{sku:'00123',grams:4500});
 assert.equal(decodeWeightLabel(ean('230000010750'),defaultWeightLabel()),null);
 assert.equal(decodeWeightLabel(ean('220000010750'),p),null);
 assert.equal(decodeWeightLabel('1234',p),null);
});
test('checksum, limites e formato inválido não viram venda',()=>{
 const p={...defaultWeightLabel(),enabled:true},valid=ean('230000010750');
 assert.throws(()=>decodeWeightLabel(valid.slice(0,-1)+((+valid[12]+1)%10),p),/verificador/);
 assert.throws(()=>decodeWeightLabel(ean('230000010000'),p),/Peso/);
 assert.throws(()=>decodeWeightLabel(ean('230001999999'),{...p,pluLength:4,gramsPerUnit:100}),/Peso/);
 for(const profile of [{...p,prefix:'31'},{...p,pluLength:7},{...p,gramsPerUnit:0},{...p,enabled:'true'}])assert.throws(()=>validateWeightLabel(profile),/Perfil/);
});
