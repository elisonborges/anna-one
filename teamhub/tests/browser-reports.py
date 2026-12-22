from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse,parse_qs
import json,time,os
root=Path(__file__).resolve().parents[1]/'public'
a='00000000-0000-4000-8000-000000000001';b='00000000-0000-4000-8000-000000000002'
oa='10000000-0000-4000-8000-000000000001';ob='10000000-0000-4000-8000-000000000002'
orgs=[dict(id=oa,name='Alpha',display_name='Instituto Educacional AnnA One – Projetos e Serviços',master_institution_id=a,role='manager',workspace_ready=True,logo_url=''),dict(id=ob,name='Beta',display_name='Beta',master_institution_id=b,role='member',workspace_ready=True,logo_url='')]
def scenario(page,logged,master=False):
 downloads=[]
 errors=[];calls=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 def route(r):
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
  elif p=='/api/projects':d={'role':'admin' if master and org==oa else 'manager' if org==oa else 'member','projects':[dict(id='project-'+org,name='Projeto Alpha' if org==oa else 'Projeto Beta',description='Synthetic',card_color='blue',card_type='project',total=1,done=0,manager_subject='member',owner_subject='member',completion_status='active',access_mode='restricted',created_at='2026-12-21T00:00:00Z')]}
  elif p=='/api/reports':
   d=dict(projects=[dict(project_id='project-'+org,project_name='Projeto Alpha',project_created_at='2026-12-21T00:00:00Z',completion_status='active',total_tasks=1,done_tasks=0,project_pending_seconds=0,project_pauses=0)],tasks=[],subtasks=[],pauses=[],approvals=[],blockers=[],generated_at='2026-12-22T00:00:00Z',truncated=[])
  elif p=='/api/reports/export':
   fmt=query['format'][0];downloads.append((fmt,query['project'][0],query['days'][0]))
   mime='application/pdf' if fmt=='pdf' else 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
   r.fulfill(path='/tmp/nexus-92-files/report.'+fmt,headers={'Content-Type':mime});return
  elif p=='/api/automation/runs':d={'runs':[]}
  elif p=='/api/automation/email-deliveries':d={'configured':False,'deliveries':[]}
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
 if page.viewport_size['width']<=850:page.locator('#mobile-menu-toggle').click()
 page.locator('#nexus-sidebar [data-view=reports]').click()
 page.locator('#report-file-project option').nth(1).wait_for(state='attached')
 page.locator('#report-file-project').select_option('project-'+oa)
 page.locator('#report-file-days').select_option('7')
 for fmt in ['pdf','xlsx']:
  with page.expect_download() as event:page.locator('#report-file-'+fmt).click()
  download=event.value
  assert download.suggested_filename.endswith('.'+fmt)
  assert download.path().read_bytes()[:4]==(b'%PDF' if fmt=='pdf' else b'PK\x03\x04')
 assert downloads==[('pdf','project-'+oa,'7'),('xlsx','project-'+oa,'7')]
 assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1"), page.evaluate("({w:innerWidth,doc:document.documentElement.scrollWidth,over:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+2&&e.getBoundingClientRect().width).slice(0,15).map(e=>[e.id,e.className,e.getBoundingClientRect().width,e.getBoundingClientRect().right])})")
 assert not errors,errors
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in [390,1440]:
  page=browser.new_page(viewport={'width':width,'height':900},accept_downloads=True);scenario(page,True,True);page.close()
  print(f'{width}px: PDF and Excel downloads, filters and native file signatures')
 browser.close()
