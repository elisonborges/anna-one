from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse,parse_qs
import json,time,os
root=Path(__file__).resolve().parents[1]/'public'
a='00000000-0000-4000-8000-000000000001';b='00000000-0000-4000-8000-000000000002'
oa='10000000-0000-4000-8000-000000000001';ob='10000000-0000-4000-8000-000000000002'
orgs=[dict(id=oa,name='Alpha',display_name='Instituto Educacional AnnA One – Projetos e Serviços',master_institution_id=a,role='manager',workspace_ready=True,logo_url=''),dict(id=ob,name='Beta',display_name='Beta',master_institution_id=b,role='member',workspace_ready=True,logo_url='')]
def scenario(page,logged,master=False):
 policy=dict(enabled=False,max_reject_pct=None,max_rework_pct=None,max_pending_days=None);pending=20;recovered=0;decisions=[]
 errors=[];calls=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
  nonlocal policy,pending,recovered,decisions
  u=urlparse(r.request.url);p=u.path;query=parse_qs(u.query)
  if not p.startswith('/api/'):
   file=root/('index.html' if p=='/' else p.strip('/'))
   if file.is_file():r.fulfill(path=str(file));return
   r.abort();return
  org=query.get('org',[''])[0];calls.append((p,org))
  if p=='/api/session':
   r.fulfill(status=200 if logged else 401,json=dict(subject='member',name='Synthetic',email='synthetic@example.test',expiresAt=int(time.time())+500) if logged else dict(error='Entre pelo Portal'));return
  if p=='/api/profile/self':d={'ok':True}
  elif p=='/api/me':d={'organizations':orgs,'master':master}
  elif p=='/api/workspace/select':d={'organization':next(o for o in orgs if o['master_institution_id']==r.request.post_data_json['institution_id'])}
  elif p=='/api/me/institution':d={'institutions':[dict(id=a,name='Alpha',role='manager'),dict(id=b,name='Beta',role='teacher')]}
  elif p=='/api/projects':d={'role':'admin' if master else 'member','projects':[dict(id='project-'+org,name='Projeto Alpha' if org==oa else 'Projeto Beta',description='Synthetic',card_color='blue',card_type='production',production_target=500,production_done=70,production_unit='peças',production_due_date='2027-01-31',total=1,done=0,manager_subject='member',owner_subject='member',completion_status='active',access_mode='restricted',created_at='2026-12-21T00:00:00Z')]}
  elif p=='/api/dashboard/insights':d={'summary':dict(projects=0,tasks=0,done=0,todo=0,doing=0,attention=0,overdue=0,paused_projects=0,subtasks=0,subtasks_done=0,pending_seconds=0),'projects':[],'activity':[]}
  elif p=='/api/production/dashboard':d={'cards':[dict(id='project-'+org,name='Produção de teste',target=500,completed=70+recovered,pending=0,due_date='2027-01-31',unit='peças',quality=dict(quality_enabled=True,metrics=dict(final_yield_pct=70+recovered,waiting_rework=int(pending>0)),alerts=[]))]}
  elif p.endswith('/quality-policy'):
   assert master;policy=r.request.post_data_json;d={'policy':policy}
  elif p.endswith('/quality-summary'):
   assert master
   alerts=[dict(code='reject',message='Taxa de rejeição final acima do limite.',value=10,limit=policy['max_reject_pct'])] if policy['enabled'] else []
   queue=[dict(id='entry-a',author_name='Conferente teste',operational_date='2027-01-06',shift_name='Manhã',quantity=100,quality_rework=20,rework_processed=20-pending,remaining=pending)] if pending else []
   d=dict(id='project-'+org,unit='peças',quality_enabled=True,policy=policy,alerts=alerts,range=dict(start='2027-01-01',end='2027-01-30',days=int(query.get('days',['30'])[0])),metrics=dict(gross=100,classified=100,first_pass_pct=70,final_yield_pct=70+recovered,reject_pct=10,rework_pct=20,final_approved=70+recovered,final_rejected=10,rework_recovered=recovered,rework_open=pending,awaiting_qty=0,pending_qty=0,rejected_entries_qty=0,waiting_inspection=0,waiting_approval=0,waiting_rework=int(pending>0)),queue=queue)
  elif p.endswith('/rework'):
   assert master;payload=r.request.post_data_json;assert payload['request_id'] and payload['approved']+payload['rejected']<=pending
   pending-=payload['approved']+payload['rejected'];recovered+=payload['approved'];decisions.append(payload);d={'ok':True}
  elif p.endswith('/report') and p.startswith('/api/production/'):d={'rows':[]}
  elif p.startswith('/api/production/project-'):
   d=dict(card=dict(id='project-'+org,name='Produção de teste',description='Teste',manager_subject='member',completion_status='active',target=500,unit='peças',due_date='2027-01-31',goal_mode='collective',approval_required=False,quality_enabled=True,quality_actor='operator',shifts=[]),manager=master,permission='operator',summary=dict(approved=70+recovered,pending=0),assignments=[],entries=[dict(id='entry-a',quantity=100,status='approved',operational_date='2027-01-06',quality_approved=70,quality_rejected=10,quality_rework=20,rework_approved=recovered,rework_rejected=20-pending-recovered,author_subject='member')],blockers=[],audit=[])

  elif p=='/api/attention':d={'items':[]}
  elif p=='/api/members':d={'members':[],'directory_status':'available'}
  elif p=='/api/members/sync':d={'created':1,'synchronized':2,'authorized':2}
  elif p=='/api/notifications':d={'unread':0,'notifications':[]}
  elif p=='/api/my-tasks':d={'tasks':[dict(id='task-beta',title='Tarefa Beta',project_name='Projeto Beta',status='todo')]}
  elif p=='/api/my-subtasks':d={'subtasks':[]}
  else:d={}
  r.fulfill(json=d)
 page.route('**/*',route)
 page.goto('https://nexus.test/')


 page.locator('#app').wait_for(state='visible')
 if page.viewport_size['width']<=850:page.locator('#mobile-menu-toggle').click()
 page.locator('#nexus-sidebar [data-view=projects]').click()
 page.locator('.project-card-open').first.click()
 page.locator('#production-panel').wait_for(state='visible')
 page.locator('#production-title').wait_for(state='visible')
 if master:
  page.locator('#production-tab-indicators').click()
  page.locator('#quality-content').wait_for(state='visible')
  assert 'Primeira passagem' in page.locator('#quality-kpis').inner_text()
  assert '70%' in page.locator('#quality-kpis').inner_text()
  page.locator('#quality-policy-details summary').click()
  page.locator('#quality-enabled').check()
  page.locator('#quality-reject-limit').fill('5')
  page.locator('#quality-rework-limit').fill('10')
  page.locator('#quality-pending-days').fill('2')
  page.locator('#quality-policy-save').click()
  page.wait_for_function("document.querySelector('#quality-feedback').textContent==='Limites salvos.'")
  assert 'acima do limite' in page.locator('#quality-alerts').inner_text()
  assert policy['max_reject_pct']==5
  page.locator('#quality-rework-approved').fill('8')
  page.locator('#quality-rework-rejected').fill('2')
  page.locator('#quality-rework-note').fill('Conferência do lote')
  page.locator('#quality-rework-save').click()
  page.wait_for_function("document.querySelector('#quality-rework-list').textContent.includes('Saldo 10')")
  assert len(decisions)==1 and pending==10 and decisions[0]['note']=='Conferência do lote'
  page.locator('#quality-period').select_option('7')
  page.locator('#quality-content').wait_for(state='visible')
  assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
  page.locator('#theme').click()
  assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
 else:
  assert not page.locator('#production-tab-indicators').is_visible()
  assert not page.locator('#production-quality-panel').is_visible()
 assert not errors,errors
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in [390,1440]:
  for admin in [True,False]:
   page=browser.new_page(viewport={'width':width,'height':900});scenario(page,True,admin);page.close()
  print(f'{width}px: production quality indicators, policy, rework result, periods, restricted operator')
 browser.close()
