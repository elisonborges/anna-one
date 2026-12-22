from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse,parse_qs
import json,time,os
root=Path(__file__).resolve().parents[1]/'public'
a='00000000-0000-4000-8000-000000000001';b='00000000-0000-4000-8000-000000000002'
oa='10000000-0000-4000-8000-000000000001';ob='10000000-0000-4000-8000-000000000002'
orgs=[dict(id=oa,name='Alpha',display_name='Instituto Educacional AnnA One – Projetos e Serviços',master_institution_id=a,role='manager',workspace_ready=True,logo_url=''),dict(id=ob,name='Beta',display_name='Beta',master_institution_id=b,role='member',workspace_ready=True,logo_url='')]
def scenario(page,logged,master=False):
 task_ids=['task-a','task-b'];revision=0;plan=[];templates=[];rules=[];created=[]
 tasks=[dict(id=task_ids[0],title='Preparar material',status='done',priority='medium',description='',labels=[],assignees=[],subtask_total=0,subtask_done=0),dict(id=task_ids[1],title='Entregar projeto',status='todo',priority='medium',description='',labels=[],assignees=[],subtask_total=0,subtask_done=0)]
 errors=[];calls=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
  nonlocal plan,revision,templates,rules,created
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
  elif p=='/api/projects' and r.request.method=='POST':
   created.append(r.request.post_data_json);d={'project':{'id':'created-project'}}
  elif p=='/api/projects':d={'role':'admin' if master else 'member','projects':[dict(id='project-'+org,name='Projeto Alpha' if org==oa else 'Projeto Beta',description='Synthetic',card_color='blue',card_type='project',total=1,done=0,manager_subject='member',owner_subject='member',completion_status='active',access_mode='restricted',created_at='2026-12-21T00:00:00Z')]}
  elif p.endswith('/tasks') and p.startswith('/api/projects/'):d={'tasks':tasks,'role':'admin' if master else 'member'}
  elif p.endswith('/members') and p.startswith('/api/cards/'):d={'members':[],'restricted':True}
  elif p=='/api/project-templates':d={'templates':templates}
  elif p.startswith('/api/project-templates/'):
   templates[0]['active']=r.request.post_data_json['active'];d={'template':templates[0]}
  elif p.endswith('/template'):
   templates.append(dict(id='template-one',name=r.request.post_data_json['name'],active=True,task_count=2));d={'template':templates[-1],'task_count':2}
  elif p.endswith('/recurrences'):d={'rules':rules,'editable':True,'mode':'best-effort'}
  elif '/recurrences/' in p:
   if p.endswith('/run'):d={'created':0,'blocked':0,'failed':0}
   else:
    body=r.request.post_data_json
    if rules:
     assert body['revision']==rules[0]['revision'];rules[0]['revision']+=1;rules[0]['active']=body['active']
    else:rules.append(dict(id='rule1',source_task_id=task_ids[0],title=tasks[0]['title'],frequency=body['frequency'],next_date=body['next_date'],active=True,revision=1,generated=0,last_result='waiting'))
    d={'rule':rules[0]}
  elif p.endswith('/schedule'):
   if r.request.method=='PUT':
    payload=r.request.post_data_json
    assert payload['revision']==revision and master
    revision+=1;plan=payload['plan']
   d={'revision':revision,'editable':master,'tasks':tasks,'plan':plan,'duration_days':2 if plan else 0,'items':[dict(x,critical=True,slack_days=0,duration_days=0 if x['milestone'] else 2,date_conflict=False,waiting=False) for x in plan]}
  elif p=='/api/dashboard/insights':d={'summary':dict(projects=0,tasks=0,done=0,todo=0,doing=0,attention=0,overdue=0,paused_projects=0,subtasks=0,subtasks_done=0,pending_seconds=0),'projects':[],'activity':[]}
  elif p=='/api/production/dashboard':d={'cards':[]}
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
 def nav(view):
  if page.viewport_size['width']<=850:page.locator('#mobile-menu-toggle').click()
  page.locator('#nexus-sidebar [data-view='+view+']').click()
 nav('projects')
 page.locator('.project-card-open').first.click()
 page.locator('#board').wait_for(state='visible')
 assert page.locator('#reuse-toggle').is_visible()==master
 if master:
  page.locator('#reuse-toggle').click()
  page.wait_for_function("document.querySelector('#recurrence-task').options.length===2")
  page.locator('#template-name').fill('Modelo mensal')
  page.locator('#template-save').click()
  page.wait_for_function("document.querySelector('#reuse-feedback').textContent.includes('Modelo salvo')")
  page.locator('#recurrence-task').select_option('task-a')
  page.locator('#recurrence-frequency').select_option('monthly')
  page.locator('#recurrence-next').fill('2027-12-31')
  page.locator('#recurrence-save').click()
  page.wait_for_function("document.querySelector('#recurrence-list').textContent.includes('Mensal')")
  assert rules[0]['active']
  page.locator('#recurrence-run').click()
  page.wait_for_function("document.querySelector('#reuse-feedback').textContent.includes('0 tarefa(s) gerada(s)')")
  page.locator('#recurrence-list button').filter(has_text='Desativar').click()
  page.wait_for_function("document.querySelector('#recurrence-list').textContent.includes('Desativada')")
  assert not rules[0]['active']
  assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
  nav('projects')
  page.locator('#template-catalog-toggle').click()
  page.wait_for_function("document.querySelector('#template-catalog-list').textContent.includes('Modelo mensal')")
  page.locator('#template-catalog-list button').click()
  page.wait_for_function("document.querySelector('#template-catalog-list').textContent.includes('Desativado')")
  page.locator('#template-catalog-list button').click()
  page.wait_for_function("document.querySelector('#template-catalog-list').textContent.includes('Disponível')")
  page.locator('#new-project').click()
  page.wait_for_function("document.querySelector('#project-template option[value=\"custom:template-one\"]')")
  page.locator('#field-name').fill('Novo projeto de modelo')
  page.locator('#project-template').select_option('custom:template-one')
  page.locator('#save').click()
  page.wait_for_function("!document.querySelector('#dialog').open")
  assert created[-1]['template']=='custom:template-one'
 else:
  nav('projects')
  assert not page.locator('#template-catalog-toggle').is_visible()
  assert not page.locator('#new-project').is_visible()
 assert not errors,errors
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in [390,1440]:
  for admin in [True,False]:
   page=browser.new_page(viewport={'width':width,'height':900})
   scenario(page,True,admin)
   page.close()
  print(f'{width}px: models catalog/save/create, recurrence configure/execute/pause and member denial')
 browser.close()
