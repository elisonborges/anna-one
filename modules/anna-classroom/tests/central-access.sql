-- Synthetic fixture only. Run in an empty PostgreSQL database, never production.
CREATE ROLE classroom_api_service;
CREATE SCHEMA anna_classroom;
CREATE SCHEMA business;
CREATE SCHEMA neon_auth;
CREATE TABLE neon_auth."user"(id uuid PRIMARY KEY,"emailVerified" boolean,banned boolean);
CREATE TABLE public.institutions(id uuid PRIMARY KEY,name text,status text,parent_institution_id uuid);
CREATE TABLE public.modules(id uuid PRIMARY KEY,code text,status text);
CREATE TABLE public.memberships(institution_id uuid,user_id uuid,active boolean,role text);
CREATE TABLE public.platform_admins(user_id uuid PRIMARY KEY);
CREATE TABLE public.user_module_permissions(institution_id uuid,user_id uuid,module_id uuid,enabled boolean);
CREATE TABLE public.test_effective(institution_id uuid,module_id uuid,enabled boolean);
CREATE VIEW business.master_effective_institution_modules AS SELECT * FROM public.test_effective;
GRANT USAGE ON SCHEMA anna_classroom TO classroom_api_service;
INSERT INTO neon_auth."user" VALUES
 ('00000000-0000-4000-8000-000000000001',true,false),
 ('00000000-0000-4000-8000-000000000002',true,false),
 ('00000000-0000-4000-8000-000000000003',true,false),
 ('00000000-0000-4000-8000-000000000004',false,false),
 ('00000000-0000-4000-8000-000000000005',true,true);
INSERT INTO public.platform_admins VALUES
 ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000004'),('00000000-0000-4000-8000-000000000005');
INSERT INTO public.institutions VALUES
 ('10000000-0000-4000-8000-000000000001','A','active',null),
 ('10000000-0000-4000-8000-000000000002','B','active',null),
 ('10000000-0000-4000-8000-000000000003','Unidade A','active','10000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000004','Inativa','inactive',null);
INSERT INTO public.modules VALUES
 ('20000000-0000-4000-8000-000000000001','turmas-e-alunos','available'),
 ('20000000-0000-4000-8000-000000000002','labpc','available');
INSERT INTO public.test_effective SELECT i.id,m.id,true FROM public.institutions i CROSS JOIN public.modules m WHERE i.status='active';
INSERT INTO public.memberships VALUES
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',true,'institution_admin'),
 ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000002',true,'institution_admin'),
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003',true,'teacher'),
 ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000003',true,'teacher');
INSERT INTO public.user_module_permissions VALUES
 ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001',true),
 ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001',true);
