(function(root){
 'use strict';
 const valid=/^[A-Za-z0-9_-]{43}$/;
 function link(token,origin,page){
  if(!valid.test(token))throw Error('Token inválido');
  const base=new URL(origin);
  if(!['https:','http:'].includes(base.protocol)||base.username||base.password||base.origin!==origin)throw Error('Endereço inválido');
  return new URL('/'+page+'#'+token,base).href;
 }
 const url=(token,origin)=>link(token,origin,'digital-ticket.html');
 const entryUrl=(token,origin)=>link(token,origin,'queue-entry.html');
 function matrix(value,generator){
  const q=generator(0,'M');q.addData(value,'Byte');q.make();return q;
 }
 function draw(canvas,value,generator=root.qrcode){
  const qr=matrix(value,generator),count=qr.getModuleCount(),quiet=4,scale=8,side=(count+2*quiet)*scale;
  canvas.width=canvas.height=side;const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,side,side);ctx.fillStyle='#000';
  for(let r=0;r<count;r++)for(let c=0;c<count;c++)if(qr.isDark(r,c))ctx.fillRect((c+quiet)*scale,(r+quiet)*scale,scale,scale);
 }
 const api={url,entryUrl,matrix,draw};
 if(typeof module==='object'&&module.exports)module.exports=api;else root.flowDigitalQR=api;
})(typeof window==='undefined'?globalThis:window);
