-- ONLY for a fresh disposable test database. No real identities, provider credentials or data.
CREATE ROLE anna_business_runtime LOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE authenticated NOLOGIN;
CREATE TABLE public.app_users(id uuid PRIMARY KEY);
CREATE TABLE public.platform_admins(user_id uuid PRIMARY KEY REFERENCES public.app_users);
CREATE TABLE public.institution_groups(id uuid PRIMARY KEY,name text);
CREATE TABLE public.institutions(id uuid PRIMARY KEY,name text,status text,client_code text,organization_kind text,parent_institution_id uuid,group_id uuid);
CREATE TABLE public.modules(id uuid PRIMARY KEY,code text,status text);
CREATE TABLE public.institution_modules(institution_id uuid,module_id uuid,enabled boolean,PRIMARY KEY(institution_id,module_id));
INSERT INTO public.app_users VALUES ('21000000-0000-4000-8000-000000000001'),('21000000-0000-4000-8000-000000000002'),('21000000-0000-4000-8000-000000000003'),('21000000-0000-4000-8000-000000000004');
INSERT INTO public.platform_admins VALUES ('21000000-0000-4000-8000-000000000001');
