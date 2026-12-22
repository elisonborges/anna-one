from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse,parse_qs
import json,time,os
root=Path(__file__).resolve().parents[1]/'public'
a='00000000-0000-4000-8000-000000000001';b='00000000-0000-4000-8000-000000000002'
oa='10000000-0000-4000-8000-000000000001';ob='10000000-0000-4000-8000-000000000002'
orgs=[dict(id=oa,name='Alpha',display_name='Instituto Educacional AnnA One – Projetos e Serviços',master_institution_id=a,role='manager',workspace_ready=True,logo_url=''),dict(id=ob,name='Beta',display_name='Beta',master_institution_id=b,role='member',workspace_ready=True,logo_url='')]
def scenario(page,logged,role):
 master=role=='admin';weekly=120;estimate=240;puts=[]
 errors=[];calls=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
  nonlocal weekly,estimate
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
  elif p=='/api/projects':d={'role':role,'projects':[dict(id='project-'+org,name='Projeto Alpha' if org==oa else 'Projeto Beta',description='Synthetic',card_color='blue',card_type='project',total=1,done=0,manager_subject='member',owner_subject='member',completion_status='active',access_mode='restricted',created_at='2026-12-21T00:00:00Z')]}
  elif p=='/api/dashboard/insights':d={'summary':dict(projects=0,tasks=0,done=0,todo=0,doing=0,attention=0,overdue=0,paused_projects=0,subtasks=0,subtasks_done=0,pending_seconds=0),'projects':[],'activity':[]}
  elif p=='/api/production/dashboard':d={'cards':[]}
  elif p=='/api/attention':d={'items':[]}
  elif p=='/api/members':d={'members':[dict(auth_subject='member',display_name='Colaborador teste',email='synthetic@example.test',active=True,role=role)],'directory_status':'available'}
  elif p=='/api/team/assignments':d={'projects':[],'tasks':[],'subtasks':[]}
  elif p=='/api/team/capacity/limit':
   assert role=='admin';body=r.request.post_data_json;weekly=body['weekly_minutes'];puts.append(body);d={'capacity':body}
  elif p=='/api/team/capacity/estimate':
   body=r.request.post_data_json;estimate=body['estimated_minutes'];puts.append(body);d={'activity':body}
  elif p=='/api/team/capacity':
   from datetime import date,timedelta
   start=query.get('week',['2027-01-04'])[0];end=(date.fromisoformat(start)+timedelta(days=6)).isoformat()
   d={'range':{'start':start,'end':end},'scope':'organization' if master else 'managed_projects','can_configure':master,'members':[dict(auth_subject='member',display_name='Colaborador teste',weekly_minutes=weekly,load_minutes=estimate,open_count=1,week_count=1,unknown_effort=0,undated=0,backlog=0,paused=0,percent=round(estimate/weekly*100) if weekly else None,status='overloaded' if estimate>weekly else 'available',remaining_minutes=weekly-estimate)],'summary':dict(overloaded=int(estimate>weekly),near=0,unconfigured=0,week=1,unknown_effort=0,undated=0,backlog=0,unassigned=0,unavailable_assignments=0),'activities':[dict(id='task-a',parent_task_id='task-a',kind='task',project_id='project-'+org,project_name='Projeto Alpha',title='Planejar atividade',estimated_minutes=estimate,start=start,end=start,assignees=['member'],assignment_count=1,unavailable_count=0,in_week=True,undated=False,backlog=False,paused=False,editable=True,week_minutes=estimate)]}

  elif p=='/api/members/sync':d={'created':1,'synchronized':2,'authorized':2}
  elif p=='/api/notifications':d={'unread':0,'notifications':[]}
  elif p=='/api/my-tasks':d={'tasks':[dict(id='task-beta',title='Tarefa Beta',project_name='Projeto Beta',status='todo')]}
  elif p=='/api/my-subtasks':d={'subtasks':[]}
  else:d={}
  r.fulfill(json=d)
 page.route('**/*',route)
 page.goto('https://nexus.test/')


 page.locator('#app').wait_for(state='visible')
 if role=='member':
  if page.viewport_size['width']<=850:page.locator('#mobile-menu-toggle').click()
  assert not page.locator('#nexus-sidebar [data-view=team]').is_visible()
  assert not page.locator('#capacity-panel').is_visible()
  return
 if page.viewport_size['width']<=850:page.locator('#mobile-menu-toggle').click()
 page.locator('#nexus-sidebar [data-view=team]').click()
 page.locator('#team-capacity-toggle').wait_for(state='visible')
 page.locator('#team-capacity-toggle').click()
 page.locator('#capacity-content').wait_for(state='visible')
 assert 'Sobrecarga estimada' in page.locator('#capacity-roster').inner_text()
 if master:
  page.locator('#capacity-roster input').fill('8')
  page.locator('#capacity-roster button').click()
  page.wait_for_function("document.querySelector('#capacity-feedback').textContent==='Planejamento atualizado.'")
  assert weekly==480
  assert 'Dentro da capacidade estimada' in page.locator('#capacity-roster').inner_text()
 else:
  assert page.locator('#capacity-roster input').count()==0
  assert 'não representa disponibilidade total' in page.locator('#capacity-scope').inner_text()
 page.locator('#capacity-activity-details summary').click()
 page.locator('#capacity-activities input').fill('6')
 page.locator('#capacity-activities form button').click()
 page.wait_for_function("document.querySelector('#capacity-feedback').textContent==='Planejamento atualizado.'")
 assert estimate==360
 week=page.locator('#capacity-week').input_value()
 page.locator('#capacity-next').click()
 page.locator('#capacity-content').wait_for(state='visible')
 assert page.locator('#capacity-week').input_value()!=week
 page.locator('#capacity-filter').select_option('missing')
 assert 'Nenhuma atividade' in page.locator('#capacity-activities').inner_text()
 assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
 page.locator('#theme').click()
 assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
 page.locator('#team-capacity-toggle').click()
 assert not page.locator('#capacity-panel').is_visible()
 assert not errors,errors
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in [390,1440]:
  for role in ['admin','manager','member']:
   page=browser.new_page(viewport={'width':width,'height':900});scenario(page,True,role);page.close()
  print(f'{width}px: capacity scope, weekly limits, estimate, filter, navigation and member denial')
 browser.close()
