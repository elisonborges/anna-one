// Optional bounded queries; legacy clients retain existing behavior.
export function readMonth(value,year){
 if(value===null)return {from:null,to:null};
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(value))return null;
 const y=Number(value.slice(0,4)),m=Number(value.slice(5));
 if(y<2026||y>2100||year!==undefined&&y!==year)return null;
 return {from:value+"-01",to:m===12?(y+1)+"-01-01":String(y)+"-"+String(m+1).padStart(2,"0")+"-01"};
}
export function readPage(params,defaultLimit=200){
 const l=params.get("limit"),o=params.get("offset");
 if(l===null&&o===null)return {limit:defaultLimit,offset:0,paged:false};
 if(!/^(?:[1-9]\d{0,2})$/.test(l||"")||Number(l)>200||o!==null&&(!/^(?:0|[1-9]\d{0,5})$/.test(o)||Number(o)>100000))return null;
 return {limit:Number(l),offset:Number(o||0),paged:true};
}
