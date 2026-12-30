// Restricted-circulation EAN-13 weight labels. Explicit store configuration, not a universal scale format.
// The value field is grams (or multiples of grams), never a price. Require operator confirmation.
export const defaultWeightLabel=()=>({enabled:false,prefix:'23',pluLength:6,gramsPerUnit:1});
export function validateWeightLabel(value){
 if(!value||typeof value.enabled!=='boolean'||typeof value.prefix!=='string'||!/^2\d$/.test(value.prefix)||![4,5,6].includes(value.pluLength)||![1,10,100].includes(value.gramsPerUnit))throw Error('Perfil de etiqueta inválido.');
 return {enabled:value.enabled,prefix:value.prefix,pluLength:value.pluLength,gramsPerUnit:value.gramsPerUnit};
}
export function ean13CheckDigit(body){
 if(typeof body!=='string'||!/^\d{12}$/.test(body))throw Error('Código EAN-13 inválido.');
 return String((10-[...body].reduce((sum,n,i)=>sum+Number(n)*(i%2?3:1),0)%10)%10);
}
export function decodeWeightLabel(code,profile){
 const p=validateWeightLabel(profile||defaultWeightLabel());
 if(!p.enabled||typeof code!=='string'||!/^\d{13}$/.test(code)||!code.startsWith(p.prefix))return null;
 if(ean13CheckDigit(code.slice(0,12))!==code[12])throw Error('Etiqueta com dígito verificador inválido. Leia novamente.');
 const sku=code.slice(2,2+p.pluLength),grams=Number(code.slice(2+p.pluLength,12))*p.gramsPerUnit;
 if(!Number.isSafeInteger(grams)||grams<1||grams>1000000)throw Error('Peso da etiqueta fora do limite. Confira na balança.');
 return {sku,grams};
}
