-- AnnA Connect: projeção institucional deliberada, sem copiar documentos/alunos.
-- A migração não ativa políticas nem cria publicações.
CREATE SCHEMA IF NOT EXISTS agenda_display;
REVOKE ALL ON SCHEMA agenda_display FROM PUBLIC;

CREATE TABLE IF NOT EXISTS agenda_display.policies (
 institution_id uuid PRIMARY KEY REFERENCES public.institutions(id),
 enabled boolean NOT NULL DEFAULT false,
 generation uuid NOT NULL DEFAULT gen_random_uuid(),
 changed_by uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agenda_display.publications (
 id uuid PRIMARY KEY,
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 generation uuid NOT NULL,
 channel_id uuid NOT NULL,
 screen_id uuid NOT NULL,
 template text NOT NULL CHECK(template IN ('inicio_aulas','encerramento_aulas','avaliacoes','reuniao','evento_escolar','feriado','sem_aulas','comunicado_secretaria','alteracao_horario')),
 event_date date NOT NULL CHECK(event_date BETWEEN DATE '2020-01-01' AND DATE '2100-12-31'),
 event_time time,
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz,
 revoked_by uuid,
 CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '31 days')
);
CREATE INDEX IF NOT EXISTS agenda_display_screen_window ON agenda_display.publications(institution_id,channel_id,screen_id,starts_at,ends_at) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS agenda_display_institution_history ON agenda_display.publications(institution_id,created_at DESC);
REVOKE ALL ON ALL TABLES IN SCHEMA agenda_display FROM PUBLIC;

-- Oferta institucional efetiva da Agenda; unidade e matriz devem estar ativas.
CREATE OR REPLACE FUNCTION agenda_display.agenda_enabled(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,business
AS $$
 SELECT EXISTS(
 SELECT 1 FROM public.institutions i JOIN public.modules m ON m.code='agenda' AND m.status='available'
 JOIN public.institution_modules im ON im.institution_id=i.id AND im.module_id=m.id AND im.enabled
 LEFT JOIN public.institutions p ON p.id=i.parent_institution_id
 LEFT JOIN business.master_effective_institution_modules pm ON pm.institution_id=p.id AND pm.module_id=m.id
 WHERE i.id=p_id AND i.status='active' AND (p.id IS NULL OR (p.status='active' AND pm.enabled))
 )
$$;
-- Master tem controle, administrador apenas da instituição exata, com acesso à Agenda.
CREATE OR REPLACE FUNCTION agenda_display.can_manage(p_actor uuid,p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,business
AS $$
 SELECT EXISTS(SELECT 1 FROM public.institutions i WHERE i.id=p_id AND i.status='active') AND
 (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor)
 OR (agenda_display.agenda_enabled(p_id) AND EXISTS(
 SELECT 1 FROM public.memberships mb JOIN public.modules m ON m.code='agenda' AND m.status='available'
 WHERE mb.institution_id=p_id AND mb.user_id=p_actor AND mb.active AND mb.role='institution_admin'
 AND (EXISTS(SELECT 1 FROM public.user_module_permissions up WHERE up.institution_id=p_id AND up.user_id=p_actor AND up.module_id=m.id AND up.enabled)
 OR NOT EXISTS(SELECT 1 FROM public.user_module_permissions up WHERE up.institution_id=p_id AND up.user_id=p_actor))
 )))
$$;
-- Datas oriundas do calendário precisam corresponder à versão vigente.
CREATE OR REPLACE FUNCTION agenda_display.calendar_matches(p_id uuid,p_template text,p_date date) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public
AS $$
 SELECT p_template NOT IN ('inicio_aulas','encerramento_aulas','sem_aulas','feriado') OR EXISTS(
 SELECT 1 FROM public.agenda_school_calendars c WHERE c.institution_id=p_id AND c.academic_year=extract(year FROM p_date)::int
 AND (CASE p_template WHEN 'inicio_aulas' THEN c.config->>'start'=p_date::text
 WHEN 'encerramento_aulas' THEN c.config->>'end'=p_date::text
 ELSE EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.config->'exceptions')='array' THEN c.config->'exceptions' ELSE '[]'::jsonb END) e WHERE e->>'kind'='closed' AND e->>'date'=p_date::text) END)
 )
$$;
-- Nenhum conteúdo de alunos, texto livre, anexo, dados de turma ou identidade é retornado.
CREATE OR REPLACE FUNCTION agenda_display.screen_feed(p_id uuid,p_channel uuid,p_screen uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public,business
AS $$
 SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.event_date,x.template),'[]'::jsonb)
 FROM (
 SELECT a.template,a.event_date,to_char(a.event_time,'HH24:MI') AS event_time,
 greatest(0,least(20,floor(extract(epoch FROM (a.ends_at-now())))::int)) AS ttl_seconds
 FROM agenda_display.publications a JOIN agenda_display.policies p ON p.institution_id=a.institution_id AND p.enabled AND p.generation=a.generation
 WHERE a.institution_id=p_id AND a.channel_id=p_channel AND a.screen_id=p_screen
 AND a.revoked_at IS NULL AND a.starts_at<=now() AND a.ends_at>now()+interval '1 second'
 AND agenda_display.agenda_enabled(p_id)
 AND agenda_display.calendar_matches(p_id,a.template,a.event_date)
 AND business.master_display_screen_allowed(p_id,p_channel,p_screen)
 ORDER BY a.event_date,a.template,a.id LIMIT 12
 ) x
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA agenda_display FROM PUBLIC;
GRANT USAGE ON SCHEMA agenda_display TO anna_master_worker;
GRANT SELECT,INSERT,UPDATE ON agenda_display.policies,agenda_display.publications TO anna_master_worker;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA agenda_display TO anna_master_worker;
GRANT EXECUTE ON FUNCTION business.master_display_screen_allowed(uuid,uuid,uuid) TO anna_master_worker;
