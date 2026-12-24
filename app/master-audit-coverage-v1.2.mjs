// Evidence classification, not a live health check. No private counts, records or database identifiers.
export const checkedAt='23/12/2026';
export const coverage=[
 ['Central AnnA One','central','Histórico administrativo central; consulta Master nesta página.'],
 ['AnnA Flow','pilot','Referências verificadas do piloto AnnA One; trilha nativa permanece na origem.'],
 ['AnnA Display','pilot','Referências de ciclo de credencial no piloto AnnA One; histórico nativo preservado.'],
 ['AnnA Inventory','native-evidence','Trilhas patrimoniais e de operação; amostra nativa com registros.'],
 ['AnnA Service Desk','native-evidence','Histórico de chamados; amostra nativa com registros.'],
 ['AnnA Guia','native-evidence','Atividade administrativa; amostra nativa com registros.'],
 ['AnnA Nexus','native-structure','Estrutura nativa de auditoria de produção localizada; amostra consultada sem eventos.'],
 ['AnnA Recepção','native-structure','Trilhas administrativas e de operação localizadas; amostras consultadas sem eventos.'],
 ['AnnA Agenda','native-structure','Históricos acadêmicos e de calendário localizados; amostras consultadas sem eventos.'],
 ['AnnA Classroom','native-structure','Históricos de publicação, avaliação, contas e avisos localizados; amostras consultadas sem eventos.'],
 ['AnnA Business','native-structure','Trilhas por operação e auditoria central localizada; amostra consultada sem eventos.'],
 ['AnnA TV','native-structure','Históricos administrativos e de publicação localizados no banco Display; amostra administrativa sem eventos.'],
 ['AnnA Media Network','native-structure','Eventos comerciais e de reprodução localizados; amostra comercial sem eventos.'],
 ['AnnA Analytics','native-structure','Trilha de propriedades localizada; amostra consultada sem eventos.'],
 ['AnnA Connect','review','Há estruturas centrais de eventos; outras fontes de governança devem ser conferidas.'],
 ['AnnA Meet','review','Nenhuma tabela de auditoria identificada pelo levantamento nominal; revisar outras fontes.'],
 ['Health Monitor','separate','Medições de saúde e disponibilidade não são auditoria de ações de usuário.']
];
export const labels={central:'Central',pilot:'Referência piloto', 'native-evidence':'Trilha nativa com registros','native-structure':'Estrutura / amostra vazia',review:'Revisão complementar',separate:'Finalidade distinta'};
export function renderCoverage(document,container){
 for(const [name,state,note] of coverage){const row=document.createElement('tr');for(const v of [name,labels[state],note]){const td=document.createElement('td');td.textContent=v;row.append(td)}container.append(row)}
}
export function attachCoverage(document,audit){
 renderCoverage(document,document.getElementById('audit-coverage-rows'));
 const action=document.getElementById('audit-action');
 for(const btn of document.querySelectorAll('[data-audit-origin]')){
  btn.addEventListener('click',()=>{const prefix=btn.dataset.auditOrigin;action.value=prefix;action.dispatchEvent(new document.defaultView.Event('input',{bubbles:true}));audit.load(false)});
 }
}
