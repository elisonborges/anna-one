// Self-contained native PDF and XLSX exports, generated server-side without external services.
const clean=v=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').slice(0,32700);
const asNumber=v=>v===null||v===undefined||v===''?null:Number.isFinite(Number(v))?Number(v):null;
const hours=v=>Math.round(Number(v||0)/36)/100;
const fmtDate=v=>v?String(v).slice(0,10).split('-').reverse().join('/'):'';
const labels={todo:'A fazer',doing:'Em andamento',done:'Concluída',active:'Ativo',review:'Em validação',completed:'Concluído',pending:'Pendente',analysis:'Em análise',executing:'Em execução',waiting:'Aguardando retorno',blocked:'Bloqueado',resolved:'Resolvido',approved:'Aprovado',rejected:'Rejeitado',awaiting_quality:'Aguardando conferência',material:'Falta de material',energy:'Falta de energia',machine:'Problema na máquina',other:'Outro'};
const label=v=>labels[v]||v||'';
export function reportSheets(data,{scope,range,projectId,names={},organization='Organização selecionada'}){
 const projects=new Map(data.projects.map(x=>[x.project_id,x.project_name]));
 const name=x=>x?(names[x]||'Colaborador'):'';
 const persons=(ids,primary)=>[...new Set([...(Array.isArray(ids)?ids:[]),primary].filter(Boolean))].map(name).join(', ');
 const title=id=>projects.get(id)||'Projeto';
 const taskStatus=t=>t.deleted_at?'Excluída':t.archived_at?'Arquivada':label(t.status);
 const sheet=(name,headers,rows)=>({name,headers,rows});
 const sheets=[sheet('Resumo',['Indicador','Valor'],[
  ['Organização',organization],['Escopo',scope==='organization'?'Organização selecionada':'Projetos sob gestão'],['Projeto',projectId?title(projectId):'Todos do escopo'],
  ['Período dos registros',fmtDate(range.start)+' a '+fmtDate(range.end)],['Gerado em (UTC)',data.generated_at],
  ['Projetos atuais',data.projects.length],['Tarefas no período',data.tasks.length],['Subtarefas no período',data.subtasks.length],
  ['Registros de pausa',data.pauses.length],['Validações',data.approvals.length],['Impedimentos',data.blockers.length],['Linhas de produção',data.production.length],
  ['Limite de exportação','Até 1000 registros por seção (projetos: 2000); PDF resume 60 por seção e abrevia textos extensos.'],
  ['Seções limitadas',(data.truncated||[]).join(', ')||'Nenhuma'],
  ['Critério','Período por criação do registro; produção/impedimentos pela data operacional. Totais atuais e duração de pausas não são horas efetivamente trabalhadas.'],
  ['Qualidade','Taxas por card, sem misturar unidades. Base somente classificada e contabilizada.']
 ])];
 sheets.push(sheet('Projetos',['Projeto','Tipo','Criação','Situação','Tarefas atuais','Concluídas','Pausas totais','Horas de pausa'],data.projects.map(p=>[p.project_name,p.card_type==='production'?'Produção':'Projeto',fmtDate(p.project_created_at),p.project_paused_at?'Pausado':label(p.completion_status),asNumber(p.total_tasks),asNumber(p.done_tasks),asNumber(p.project_pauses),hours(p.project_pending_seconds)])));
 sheets.push(sheet('Tarefas',['Projeto','Tarefa','Situação','Tratamento','Responsáveis','Criação','Prazo','Esforço estimado (h)','Pausas','Horas de pausa'],data.tasks.map(t=>[title(t.project_id),t.title,taskStatus(t),label(t.treatment_status),persons(t.assignees,t.assignee_subject),fmtDate(t.created_at),fmtDate(t.due_at),t.estimated_minutes==null?null:Math.round(t.estimated_minutes/60*100)/100,asNumber(t.pauses),hours(t.pending_seconds)])));
 sheets.push(sheet('Subtarefas',['Projeto','Tarefa principal','Subtarefa','Situação','Responsáveis','Criação','Prazo','Esforço estimado (h)'],data.subtasks.map(s=>[title(s.project_id),s.parent_title,s.title,label(s.status),persons(s.assignees,s.owner_subject),fmtDate(s.created_at),fmtDate(s.due_at),s.estimated_minutes==null?null:Math.round(s.estimated_minutes/60*100)/100])));
 sheets.push(sheet('Pausas',['Projeto','Tarefa','Motivo','Início','Término','Responsável','Duração (h)'],data.pauses.map(x=>[title(x.project_id),data.tasks.find(t=>t.id===x.task_id)?.title||(x.task_id?'Tarefa (fora do filtro)':'Projeto'),x.reason,fmtDate(x.started_at),fmtDate(x.ended_at)||'Em aberto',name(x.started_by_subject),hours(x.elapsed_seconds)])));
 sheets.push(sheet('Validações',['Projeto','Ação','Responsável','Data','Observação'],data.approvals.map(x=>[title(x.project_id),label(x.action),name(x.actor_subject),fmtDate(x.created_at),x.note])));
 sheets.push(sheet('Impedimentos',['Produção','Data operacional','Motivo','Resolução'],data.blockers.map(x=>[title(x.project_id),fmtDate(x.operational_date),label(x.reason),x.resolved?'Resolvido':'Pendente'])));
 sheets.push(sheet('Produção',['Card','Unidade','Data operacional','Turno','Situação','Bruta','Aprovação original','Rejeição original','Retrabalho solicitado'],data.production.map(x=>[title(x.project_id),x.unit,fmtDate(x.operational_date),x.shift_name||'Sem turno',label(x.status),asNumber(x.gross),asNumber(x.approved),asNumber(x.rejected),asNumber(x.rework)])));
 sheets.push(sheet('Qualidade',['Card','Unidade','Base classificada','Primeira passagem (%)','Rendimento final (%)','Rejeição final (%)','Retrabalho (%)','Recuperada','Saldo no período','Fila geral','Alertas'],data.quality.map(x=>[title(x.id),x.unit,x.metrics.classified,x.metrics.first_pass_pct,x.metrics.final_yield_pct,x.metrics.reject_pct,x.metrics.rework_pct,x.metrics.rework_recovered,x.metrics.rework_open,x.metrics.waiting_rework,x.alerts.map(a=>a.message).join('; ')])));
 return sheets;
}
const xml=s=>clean(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const tableCRC=Array.from({length:256},(_,n)=>{let c=n;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
const crc32=buf=>{let c=0xffffffff;for(const b of buf)c=tableCRC[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0};
function zip(files){
 const local=[],central=[];let offset=0,centralSize=0;
 for(const [path,content] of Object.entries(files)){
  const n=Buffer.from(path),b=Buffer.from(content,'utf8'),crc=crc32(b),h=Buffer.alloc(30),c=Buffer.alloc(46);
  h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt32LE(crc,14);h.writeUInt32LE(b.length,18);h.writeUInt32LE(b.length,22);h.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(crc,16);c.writeUInt32LE(b.length,20);c.writeUInt32LE(b.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  local.push(h,n,b);central.push(c,n);offset+=h.length+n.length+b.length;centralSize+=c.length+n.length;
 }
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(Object.keys(files).length,8);end.writeUInt16LE(Object.keys(files).length,10);end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...local,...central,end]);
}
const col=i=>{let s='';for(i++;i>0;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s};
export function buildXlsx(sheets){
 const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rels='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const files={
  '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+sheets.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+'</Types>',
  '_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rels+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml':'<workbook xmlns="'+ns+'" xmlns:r="'+rels+'"><sheets>'+sheets.map((s,i)=>'<sheet name="'+xml(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>',
  'xl/_rels/workbook.xml.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+sheets.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rels+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'<Relationship Id="rId'+(sheets.length+1)+'" Type="'+rels+'/styles" Target="styles.xml"/></Relationships>',
  'xl/styles.xml':'<styleSheet xmlns="'+ns+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0C2646"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
 };
 sheets.forEach((s,n)=>{
  const rows=[s.headers,...s.rows],last=col(s.headers.length-1)+rows.length;
  const cells=rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>{const ref=col(j)+(i+1),style=i===0?' s="1"':'';if(v===null||v===undefined)return '<c r="'+ref+'"/>';if(typeof v==='number'&&Number.isFinite(v))return '<c r="'+ref+'"'+style+'><v>'+v+'</v></c>';return '<c r="'+ref+'" t="inlineStr"'+style+'><is><t xml:space="preserve">'+xml(v)+'</t></is></c>'}).join('')+'</row>').join('');
  const cols=s.headers.map((h,j)=>'<col min="'+(j+1)+'" max="'+(j+1)+'" width="'+Math.min(55,Math.max(14,clean(h).length+4,...s.rows.slice(0,75).map(x=>clean(x[j]).length+2)))+'" customWidth="1"/>').join('');
  files['xl/worksheets/sheet'+(n+1)+'.xml']='<worksheet xmlns="'+ns+'"><dimension ref="A1:'+last+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+cols+'</cols><sheetData>'+cells+'</sheetData><autoFilter ref="A1:'+last+'"/></worksheet>';
 });
 return zip(files);
}
// WinAnsi Base14 fonts: Portuguese accents preserved; exotic glyphs replaced visibly.
const pdfText=v=>clean(v).replace(/[–—]/g,'-').replace(/[“”]/g,'"').replace(/[‘’]/g,"'").replace(/[^\x20-\xff]/g,'?').replace(/([\\()])/g,'\\$1');
const wrap=(text,width=70)=>{let out=[],line='';const source=clean(text);for(const part of (source.length>700?source.slice(0,700)+'…':source).replace(/\s+/g,' ').split(' ')){if(part.length>width){if(line)out.push(line);line='';for(let i=0;i<part.length;i+=width)out.push(part.slice(i,i+width));continue}if(line&&line.length+part.length+1>width){out.push(line);line=''}line+=(line?' ':'')+part;}if(line)out.push(line);return out.length?out:[''];};
export function buildPdf(sheets){
 const pages=[];let commands=[],y=0;
 const txt=(x,v,size=10,bold=false)=>{commands.push('BT /'+(bold?'F2':'F1')+' '+size+' Tf 1 0 0 1 '+x+' '+y+' Tm ('+pdfText(v)+') Tj ET');};
 function start(){if(commands.length)pages.push(commands.join('\n'));commands=['0.047 0.149 0.275 rg 0 775 595 67 re f','1 1 1 rg'];y=811;txt(34,'AnnA One | AnnA Nexus',19,true);y=791;txt(34,'TECNOLOGIA E EDUCAÇÃO JUNTAS  |  RELATÓRIO GERENCIAL',10);commands.push('0.05 0.13 0.25 rg');y=750;}
 function line(v,size=10,bold=false){if(y<55)start();txt(34,v,size,bold);y-=size+4;}
 start();
 for(const s of sheets){if(y<95)start();commands.push('0.05 0.42 0.80 rg');line(s.name.toUpperCase(),15,true);commands.push('0.05 0.13 0.25 rg');if(!s.rows.length){line('Nenhum registro no escopo selecionado.');y-=5;continue;}
  for(const row of s.rows.slice(0,60)){const value=row.map((v,i)=>v===null||v===undefined||v===''?null:s.headers[i]+': '+v).filter(Boolean).join(' | ');for(const w of wrap(value,55))line(w);y-=4;}
  if(s.rows.length>60)line('PDF resumido: '+(s.rows.length-60)+' registro(s) adicionais na exportação Excel.',10,true);y-=9;
 }
 if(commands.length)pages.push(commands.join('\n'));
 const objs=[null,'<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
 const kids=[];pages.forEach((body,i)=>{const page=objs.length,stream=page+1;kids.push(page+' 0 R');const footer='\n0.05 0.13 0.25 rg BT /F1 9 Tf 1 0 0 1 34 27 Tm (AnnA Nexus | Dados operacionais | Página '+(i+1)+' de '+pages.length+') Tj ET';const bytes=Buffer.from(body+footer,'latin1');objs.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+stream+' 0 R >>',Buffer.concat([Buffer.from('<< /Length '+bytes.length+' >>\nstream\n'),bytes,Buffer.from('\nendstream')]));});
 objs[2]='<< /Type /Pages /Count '+pages.length+' /Kids ['+kids.join(' ')+'] >>';
 const parts=[Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n','latin1')],offsets=[0];let offset=parts[0].length;
 for(let i=1;i<objs.length;i++){const buf=Buffer.concat([Buffer.from(i+' 0 obj\n'),Buffer.isBuffer(objs[i])?objs[i]:Buffer.from(objs[i],'latin1'),Buffer.from('\nendobj\n')]);offsets.push(offset);parts.push(buf);offset+=buf.length}
 parts.push(Buffer.from('xref\n0 '+objs.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+objs.length+' /Root 1 0 R >>\nstartxref\n'+offset+'\n%%EOF\n'));
 return Buffer.concat(parts);
}
