// CSV UTF-8 gerado por Excel/LibreOffice, separadores ; ou ,.
export function parsePeopleCsv(raw){
 if(typeof raw!=="string"||raw.length>2000000)throw Error("CSV inválido ou muito grande.");
 const text=raw.replace(/^\uFEFF/,""),first=text.split(/\r?\n/,1)[0],sep=first.includes(";")?";":",",rows=[];let row=[],field="",quoted=false,after=false;
 const push=()=>{row.push(field);field="";after=false},end=()=>{push();if(row.some(x=>x.trim()))rows.push(row);row=[]};
 for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++}else{quoted=false;after=true}}else field+=c;continue}if(after&&c!==sep&&c!=="\r"&&c!=="\n")throw Error("CSV inválido após aspas.");if(c==='"'){if(field.length)throw Error("Aspas inválidas.");quoted=true}else if(c===sep)push();else if(c==="\r"||c==="\n"){if(c==="\r"&&text[i+1]==="\n")i++;end()}else field+=c}
 if(quoted)throw Error("Aspas não fechadas.");if(field||row.length||after)end();
 const header=rows.shift()?.map(x=>x.trim().toLowerCase());if(!header||!["nome,email,perfil","nome,email,perfil,departamento,cargo"].includes(header.join(",")))throw Error("Cabeçalho esperado: nome;email;perfil;departamento;cargo (departamento e cargo opcionais).");
 if(!rows.length||rows.length>500)throw Error("Informe de 1 a 500 profissionais.");
 const roles={professor:"teacher",teacher:"teacher",coordenador:"manager",coordenacao:"manager",gestor:"manager",manager:"manager",tecnico:"technician",technician:"technician"};
 return rows.map((r,i)=>{if(r.length!==header.length)throw Error("Quantidade de colunas inválida na linha "+(i+2));const [name,email,profile,department="",job_title=""]=r.map(x=>x.trim()),key=profile.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase(),role=Object.hasOwn(roles,key)?roles[key]:null;if(!role)throw Error("Perfil inválido na linha "+(i+2));return {name,email,role,department,job_title}});
}
