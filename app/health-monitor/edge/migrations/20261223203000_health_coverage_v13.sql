BEGIN;
-- Add the validated superset before replacing the old constraint; no data removed.
ALTER TABLE public.health_monitor_checks ADD CONSTRAINT health_monitor_checks_service_code_v13 CHECK (service_code IN (
  'anna_one',
  'projetos_escolares',
  'agenda_educacional',
  'neon_agenda',
  'central_labpc',
  'supabase_auth_labpc',
  'anna_one_master_page',
  'anna_virtual_widget',
  'labpc_portal',
  'anna_flow_public',
  'health_monitor_page',
  'service_desk_portal',
  'agenda_portal',
  'eduplay_portal',
  'eduplay_quiz_arena',
  'eduplay_gamelab',
  'anna_home_page',
  'anna_login_page',
  'anna_health_widget',
  'nexus_portal',
  'classroom_portal',
  'reception_portal',
  'inventory_portal',
  'connect_portal',
  'display_portal',
  'flow_api_health',
  'classroom_api_health',
  'reception_api_health'
));
ALTER TABLE public.health_monitor_checks DROP CONSTRAINT health_monitor_checks_service_code_check;
ALTER TABLE public.health_monitor_checks RENAME CONSTRAINT health_monitor_checks_service_code_v13 TO health_monitor_checks_service_code_check;
COMMIT;
