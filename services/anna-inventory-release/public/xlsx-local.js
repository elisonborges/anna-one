import {sheetFromRows} from './import-model.js?v=0.1.15';
const decode=new TextDecoder('utf-8',{fatal:true});
const MAX_FILE=1000000,MAX_XML=8000000,MAX_ENTRIES=150;
const fail=msg=>{throw Error(msg);};
function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
export function zipIndex(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<22||bytes.length>MAX_FILE)fail('Arquivo XLSX inválido ou acima de 1 MB.');
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);let end=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(u32(i)===0x06054b50&&i+22+u16(i+20)===bytes.length){end=i;break;}
 if(end<0||u16(end+4)!==0||u16(end+6)!==0||u16(end+8)!==u16(end+10))fail('XLSX compactado inválido.');
 const count=u16(end+10),cd=u32(end+16),size=u32(end+12);if(count<1||count>MAX_ENTRIES||cd+size!==end)fail('XLSX excede limites ou está corrompido.');
 let p=cd,total=0;const files=new Map(),ranges=[];
 for(let i=0;i<count;i++){
  if(p+46>end||u32(p)!==0x02014b50)fail('Diretório ZIP inválido.');
  const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),compressed=u32(p+20),plain=u32(p+24),nl=u16(p+28),extra=u16(p+30),comment=u16(p+32),disk=u16(p+34),off=u32(p+42);
  if((flags&~0x80e)!==0||![0,8].includes(method)||disk!==0||p+46+nl+extra+comment>end||plain>MAX_XML||(total+=plain)>MAX_XML||off+30>cd)fail('XLSX criptografado, incompatível ou acima do limite descompactado.');
  const name=decode.decode(bytes.subarray(p+46,p+46+nl));if(!name||name.startsWith('/')||name.includes('\\')||name.split('/').includes('..')||files.has(name)||/vbaProject\.bin$/i.test(name))fail('Entrada XLSX inválida ou macro não permitida.');
  if(u32(off)!==0x04034b50||u16(off+6)!==flags||u16(off+8)!==method)fail('Cabeçalho ZIP incompatível.');
  const localLen=u16(off+26),localExtra=u16(off+28),start=off+30+localLen+localExtra;
  if(start+compressed>cd||decode.decode(bytes.subarray(off+30,off+30+localLen))!==name||ranges.some(([a,b])=>off<b&&start+compressed>a)||(method===0&&compressed!==plain))fail('Arquivo XLSX corrompido.');
  ranges.push([off,start+compressed]);files.set(name,{start,compressed,plain,method,crc});p+=46+nl+extra+comment;
 }
 if(p!==end)fail('Diretório XLSX inválido.');return files;
}
export async function readZipEntry(bytes,entry){
 if(!entry)fail('Componente XLSX ausente.');const raw=bytes.subarray(entry.start,entry.start+entry.compressed);let out;
 if(entry.method===0)out=raw;
 else{
  if(typeof DecompressionStream!=='function')fail('Navegador sem suporte ao XLSX. Use CSV.');
  const reader=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(),parts=[];let total=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>entry.plain||total>MAX_XML){await reader.cancel();fail('XLSX ultrapassa o tamanho declarado.');}parts.push(value);}}finally{reader.releaseLock();}
  out=new Uint8Array(total);let off=0;for(const part of parts){out.set(part,off);off+=part.length;}
 }
 if(out.length!==entry.plain||crc32(out)!==entry.crc)fail('Componente XLSX corrompido.');return out;
}
const elements=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name));
async function xml(bytes,files,path){const text=decode.decode(await readZipEntry(bytes,files.get(path)));if(/<!DOCTYPE|<!ENTITY/i.test(text))fail('XML externo não permitido.');const doc=new DOMParser().parseFromString(text,'application/xml');if(elements(doc,'parsererror').length)fail('XML da planilha inválido.');return doc;}
const getText=(node,name)=>elements(node,name).map(x=>x.textContent??'').join('');
function colIndex(ref){const m=String(ref??'').match(/^([A-Z]{1,3})([1-9][0-9]*)$/);if(!m)fail('Referência de célula inválida.');let n=0;for(const c of m[1])n=n*26+c.charCodeAt(0)-64;if(n>40)fail('Máximo de 40 colunas.');return n-1;}
export async function readWorkbook(bytes){
 const files=zipIndex(bytes),workbook=await xml(bytes,files,'xl/workbook.xml'),rels=await xml(bytes,files,'xl/_rels/workbook.xml.rels');
 const links=new Map();for(const r of elements(rels,'Relationship')){if(r.getAttribute('TargetMode')==='External')continue;const target=r.getAttribute('Target'),type=r.getAttribute('Type')||'';if(!type.endsWith('/worksheet'))continue;let path=target?.startsWith('/')?target.slice(1):'xl/'+target;if(/^xl\/worksheets\/[A-Za-z0-9._-]+\.xml$/.test(path))links.set(r.getAttribute('Id'),path);}
 const tabs=elements(workbook,'sheet');if(!tabs.length||tabs.length>10)fail('Use uma pasta com até 10 abas.');
 const shared=files.has('xl/sharedStrings.xml')?elements(await xml(bytes,files,'xl/sharedStrings.xml'),'si').map(n=>getText(n,'t')):[];
 if(shared.length>10000)fail('Planilha com muitas células de texto.');
 const result=[];
 for(const sheet of tabs){const name=(sheet.getAttribute('name')||'Planilha').slice(0,100),id=Array.from(sheet.attributes).find(x=>x.localName==='id')?.value;try{
  const doc=await xml(bytes,files,links.get(id));if(elements(doc,'f').length)fail('Há fórmulas nesta aba. Cole os resultados como valores antes de importar.');
  const rows=[];let numeric=false;for(const r of elements(doc,'row')){const cells=elements(r,'c');if(cells.length>40)fail('Máximo de 40 colunas.');const values=[],seen=new Set();for(const cell of cells){const t=cell.getAttribute('t')||'n',raw=getText(cell,'v');let value='';
    if(t==='s'){if(!/^\d+$/.test(raw)||Number(raw)>=shared.length)fail('Texto compartilhado inválido.');value=shared[Number(raw)];}
    else if(t==='inlineStr')value=getText(cell,'t');
    else if(['n','str','b','d'].includes(t)){value=raw;if(t==='n'&&raw)numeric=true;}
    else if(raw)fail('Célula com erro ou tipo incompatível.');
    if(value.length>10000)fail('Célula acima de 10.000 caracteres.');if(value==='')continue;const index=colIndex(cell.getAttribute('r'));if(seen.has(index))fail('Referência duplicada.');seen.add(index);values[index]=value;}
   if(values.some(v=>String(v??'').trim()!=='')){rows.push(Array.from({length:values.length},(_,i)=>values[i]??''));if(rows.length>101)fail('Máximo de 100 linhas de dados por lote.');}
  }
  result.push(sheetFromRows(rows,name,numeric));
 }catch(e){result.push({name,error:e.message});}}
 return result;
}
