import qrcode from './vendor/qrcode-generator-2.0.4.mjs';
export const LABEL_BASE='https://annaone.com.br/inventory/';
export function normalizeAssetCode(value){
 if(typeof value!=='string'||value.length>40)return null;
 const s=value.trim().toUpperCase().replace(/[ -]/g,'').replace(/^INV/,'');
 return /^[0-9A-F]{12}$/.test(s)?'INV-'+s.match(/.{4}/g).join('-'):null;
}
export function labelUrl(value){
 const code=normalizeAssetCode(value);if(!code)throw Error('invalid_code');
 return LABEL_BASE+'?asset='+encodeURIComponent(code);
}
export function qrMatrix(code){
 const qr=qrcode(0,'M');qr.addData(labelUrl(code),'Byte');qr.make();
 return Array.from({length:qr.getModuleCount()},(_,y)=>Array.from({length:qr.getModuleCount()},(_,x)=>qr.isDark(y,x)));
}
export function qrSvg(code,doc=document){
 const matrix=qrMatrix(code),quiet=4,n=matrix.length+quiet*2,ns='http://www.w3.org/2000/svg';
 const svg=doc.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 '+n+' '+n);svg.setAttribute('role','img');svg.setAttribute('aria-label','QR Code '+normalizeAssetCode(code));svg.setAttribute('shape-rendering','crispEdges');
 const white=doc.createElementNS(ns,'rect');white.setAttribute('width',String(n));white.setAttribute('height',String(n));white.setAttribute('fill','#fff');svg.append(white);
 const path=doc.createElementNS(ns,'path'),d=[];
 for(let y=0;y<matrix.length;y++)for(let x=0;x<matrix.length;x++)if(matrix[y][x])d.push('M'+(x+quiet)+' '+(y+quiet)+'h1v1h-1z');
 path.setAttribute('d',d.join(''));path.setAttribute('fill','#000');svg.append(path);return svg;
}
