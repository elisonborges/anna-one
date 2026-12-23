// RFC-style quoted CSV; no spreadsheet formula execution.
export function parseCSV(text){
 if(typeof text!=='string'||text.length>1000000)throw Error('file_too_large');
 text=text.replace(/^\uFEFF/,'');const records=[];let row=[],field='',quoted=false,closed=false;
 const endField=()=>{row.push(field);field='';closed=false;};
 const endRow=()=>{endField();if(row.some(x=>x!==''))records.push(row);row=[];if(records.length>1001)throw Error('too_many_rows');};
 for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;}
 else if(c===','){endField();}else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;endRow();}
 else if(c==='"'&&!field&&!closed)quoted=true;else if(closed||c==='"')throw Error('invalid_csv');else field+=c;}
 if(quoted)throw Error('invalid_csv');if(field||row.length||closed)endRow();
 if(!records.length)return [];
 const headers=records.shift().map(s=>s.trim().toLowerCase());const allowed=['name','category','patrimony','serial','location','status'];
 if(new Set(headers).size!==headers.length||!headers.includes('name')||!headers.includes('category')||headers.some(h=>!allowed.includes(h)))throw Error('invalid_headers');
 return records.map(r=>{if(r.length!==headers.length)throw Error('invalid_columns');return Object.fromEntries(headers.map((h,i)=>[h,r[i]]));});
}
export function exportCSV(rows){
 const fields=['name','category','patrimony','serial','location','status'];
 const quote=v=>{let s=String(v??'');if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 return fields.join(',')+'\r\n'+rows.map(r=>fields.map(f=>quote(r[f])).join(',')).join('\r\n');
}
