import {parsePeopleCsv} from "./organization-users-csv.js";
// Leitura local de XLSX (primeira planilha). Sem CDN, execução de fórmulas ou envio do arquivo.
const decoder=new TextDecoder("utf-8",{fatal:true}),limit=8*1024*1024;
function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^(c&1?0xedb88320:0)}return (c^0xffffffff)>>>0}
function archive(buffer){
 const a=new Uint8Array(buffer),v=new DataView(buffer),u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
 if(a.length<22||a.length>2000000)throw Error("XLSX inválido ou superior a 2 MB.");
 let end=-1;for(let i=a.length-22;i>=Math.max(0,a.length-65557);i--)if(u32(i)===0x06054b50&&i+22+u16(i+20)===a.length){end=i;break}
 if(end<0||u16(end+4)||u16(end+6)||u16(end+8)!==u16(end+10))throw Error("Arquivo XLSX não suportado.");
 const n=u16(end+10),start=u32(end+16),size=u32(end+12),files=new Map();let p=start,total=0;
 if(n>256||start+size>end)throw Error("Estrutura XLSX excessiva ou inválida.");
 for(let j=0;j<n;j++){
  if(p+46>start+size||u32(p)!==0x02014b50)throw Error("Diretório XLSX inválido.");
  const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),compressed=u32(p+20),plain=u32(p+24),nameLen=u16(p+28),extra=u16(p+30),comment=u16(p+32),offset=u32(p+42);
  if(p+46+nameLen+extra+comment>start+size)throw Error("Entrada XLSX inválida.");
  const name=decoder.decode(a.subarray(p+46,p+46+nameLen));p+=46+nameLen+extra+comment;
  if(files.has(name)||flags&1||![0,8].includes(method)||plain>limit||compressed>a.length||offset+30>start||name.includes("..")||name.startsWith("/")||name.includes("\\"))throw Error("Entrada XLSX não suportada.");
  total+=plain;if(total>24*1024*1024)throw Error("Planilha descompactada muito grande.");
  files.set(name,{method,crc,compressed,plain,offset});
 }
 return async name=>{
  const f=files.get(name);if(!f)return null;
  const off=f.offset;if(u32(off)!==0x04034b50||u16(off+8)!==f.method)throw Error("Entrada XLSX inconsistente.");
  const begin=off+30+u16(off+26)+u16(off+28);if(begin+f.compressed>start)throw Error("Dados XLSX inválidos.");
  const raw=a.subarray(begin,begin+f.compressed);let result;
  if(f.method===0)result=raw;
  else{
   if(typeof DecompressionStream!=="function")throw Error("Navegador sem suporte XLSX local. Use CSV UTF-8.");
   const reader=new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(),chunks=[];let count=0;
   try{while(true){const {done,value}=await reader.read();if(done)break;count+=value.length;if(count>f.plain||count>limit){await reader.cancel();throw Error("Expansão XLSX excessiva.");}chunks.push(value)}}finally{reader.releaseLock()}
   result=new Uint8Array(count);let cursor=0;for(const c of chunks){result.set(c,cursor);cursor+=c.length}
  }
  if(result.length!==f.plain||crc32(result)!==f.crc)throw Error("Integridade XLSX inválida.");
  return decoder.decode(result);
 };
}
function xml(text){if(!text||/<!DOCTYPE|<!ENTITY/i.test(text))throw Error("XML XLSX inválido.");const d=new DOMParser().parseFromString(text,"application/xml");if(d.getElementsByTagName("parsererror").length)throw Error("XML XLSX inválido.");return d}
const nodes=(d,n)=>Array.from(d.getElementsByTagNameNS("*",n)),textOf=d=>nodes(d,"t").map(x=>x.textContent).join("");
export async function parsePeopleXlsx(buffer){
 const read=archive(buffer),workbook=xml(await read("xl/workbook.xml")),rels=xml(await read("xl/_rels/workbook.xml.rels")),sheet=nodes(workbook,"sheet")[0];
 if(!sheet)throw Error("Nenhuma planilha no arquivo.");
 const id=sheet.getAttribute("r:id")||sheet.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships","id"),rel=nodes(rels,"Relationship").find(x=>x.getAttribute("Id")===id);
 const target=rel?.getAttribute("Target");if(!target||rel.getAttribute("TargetMode")==="External"||!rel.getAttribute("Type")?.endsWith("/worksheet"))throw Error("Planilha XLSX não suportada.");
 const path=target.startsWith("/")?target.slice(1):"xl/"+target;if(!/^xl\/worksheets\/[^/]+\.xml$/.test(path))throw Error("Caminho de planilha inválido.");
 const sheetDoc=xml(await read(path)),shared=await read("xl/sharedStrings.xml"),strings=shared?nodes(xml(shared),"si").map(textOf):[];
 const rows=[];for(const row of nodes(sheetDoc,"row")){
  const values=Array(5).fill("");let any=false;
  for(const cell of nodes(row,"c")){
   const ref=/^([A-Z]+)[1-9]\d*$/.exec(cell.getAttribute("r")||"");if(!ref)throw Error("Célula XLSX inválida.");
   const formula=nodes(cell,"f").length,v=nodes(cell,"v")[0]?.textContent??"",type=cell.getAttribute("t");
   if(formula)throw Error("Não use fórmulas na planilha de cadastro.");
   let value=type==="inlineStr"?textOf(cell):type==="s"?strings[Number(v)]:v;if(value===undefined||type==="e")throw Error("Célula XLSX inválida.");value=String(value);
   if(!value.trim())continue;any=true;
   if(!/^[A-E]$/.test(ref[1]))throw Error("A planilha possui colunas extras. Use o modelo.");
   values[ref[1].charCodeAt(0)-65]=value;
  }
  if(any)rows.push(values);if(rows.length>501)throw Error("Informe até 500 profissionais por lote.");
 }
 if(!rows.length)throw Error("Planilha vazia.");
 const count=rows[0].slice(3).some(x=>x.trim())?5:3;if(count===3&&rows.some(r=>r.slice(3).some(x=>x.trim())))throw Error("Colunas sem cabeçalho.");
 const csv=rows.map(r=>r.slice(0,count).map(x=>'"'+x.replaceAll('"','""')+'"').join(";")).join("\n");
 return parsePeopleCsv(csv);
}
