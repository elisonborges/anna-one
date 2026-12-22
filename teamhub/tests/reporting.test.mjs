import test from 'node:test';import assert from 'node:assert/strict';import {writeFile} from 'node:fs/promises';import {reportSheets,buildPdf,buildXlsx} from '../reporting.mjs';
const data={projects:[{project_id:'p',project_name:'Projetos Açúcar',card_type:'project',project_created_at:'2027-01-05',completion_status:'active',total_tasks:1,done_tasks:0,project_pending_seconds:3600,project_pauses:1}],tasks:[{project_id:'p',title:'=1+2',status:'todo',assignees:['x','x'],estimated_minutes:90,pending_seconds:3600,pauses:1,created_at:'2027-01-05'}],subtasks:[],pauses:[],approvals:[],blockers:[],production:[],quality:[],generated_at:'2027-01-06T12:00:00Z',truncated:[]};
const sheets=reportSheets(data,{scope:'managed',range:{start:'2027-01-01',end:'2027-01-06'},names:{x:'João'},organization:'Instituição'});
test('export typed values, duplicate collaborators deduplicated, formula-looking text preserved as text',()=>{
 assert.equal(sheets[1].rows[0][7],1);assert.equal(sheets[2].rows[0][1],'=1+2');assert.equal(sheets[2].rows[0][4],'João');assert.equal(sheets[2].rows[0][7],1.5);assert.equal(sheets.length,9);
});
test('PDF has cross-reference and every section; XLSX ZIP stores inline strings and numbers',()=>{
 const pdf=buildPdf(sheets),xlsx=buildXlsx(sheets);assert.equal(pdf.subarray(0,4).toString(),'%PDF');assert.match(pdf.toString('latin1'),/startxref\n\d+\n%%EOF/);
 assert.equal(xlsx.subarray(0,2).toString(),'PK');const contents=xlsx.toString('utf8');assert.match(contents,/t="inlineStr"><is><t xml:space="preserve">=1\+2<\/t>/);assert.doesNotMatch(contents,/<f>/);assert.ok(contents.includes('xl/worksheets/sheet9.xml'));
});
test('PDF bounds section detail and reports omission; workbook preserves all rows',()=>{
 const many=[{name:'Tarefas',headers:['Tarefa'],rows:Array.from({length:65},(_,i)=>['Registro '+i])}];
 assert.ok(buildPdf(many).toString('latin1').includes('PDF resumido: 5 registro'));assert.match(buildXlsx(many).toString(),/Registro 64/);
});
if(process.env.REPORT_FIXTURE_DIR){await writeFile(process.env.REPORT_FIXTURE_DIR+'/report.pdf',buildPdf(sheets));await writeFile(process.env.REPORT_FIXTURE_DIR+'/report.xlsx',buildXlsx(sheets))}
