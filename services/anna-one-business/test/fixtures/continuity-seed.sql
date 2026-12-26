-- Synthetic company, protected financial record, PDF bytes, and distinct roles.
INSERT INTO public.institutions(id,name,status) VALUES ('21000000-0000-4000-8000-000000000009','INSTITUIÇÃO FICTÍCIA CONTINUIDADE','active');
INSERT INTO public.modules VALUES ('21000000-0000-4000-8000-000000000010','fixture-continuity','available');
INSERT INTO public.institution_modules VALUES ('21000000-0000-4000-8000-000000000009','21000000-0000-4000-8000-000000000010',true);
INSERT INTO business.tenants(id,code,name,kind) VALUES
 ('21000000-0000-4000-8000-000000000005','FIX_CONT','Fictício continuidade','internal'),
 ('21000000-0000-4000-8000-000000000006','FIX_OTHER','Fictício outro','customer');
INSERT INTO business.tenant_memberships(tenant_id,user_id,role) VALUES
 ('21000000-0000-4000-8000-000000000005','21000000-0000-4000-8000-000000000001','owner'),
 ('21000000-0000-4000-8000-000000000005','21000000-0000-4000-8000-000000000002','registry_editor'),
 ('21000000-0000-4000-8000-000000000005','21000000-0000-4000-8000-000000000003','registry_viewer'),
 ('21000000-0000-4000-8000-000000000006','21000000-0000-4000-8000-000000000004','owner');
INSERT INTO core.parties(id,tenant_id,kind,legal_name,cnpj_root,created_by) VALUES
 ('21000000-0000-4000-8000-000000000007','21000000-0000-4000-8000-000000000005','PJ','Empresa fictícia','12ABC345','21000000-0000-4000-8000-000000000001'),
 ('21000000-0000-4000-8000-000000000008','21000000-0000-4000-8000-000000000005','PJ','Cliente fictício','22ABC345','21000000-0000-4000-8000-000000000001');
INSERT INTO business.companies(tenant_id,party_id) VALUES ('21000000-0000-4000-8000-000000000005','21000000-0000-4000-8000-000000000007');
INSERT INTO business.party_roles(tenant_id,party_id,role) VALUES ('21000000-0000-4000-8000-000000000005','21000000-0000-4000-8000-000000000008','customer');
BEGIN ISOLATION LEVEL SERIALIZABLE;
SET LOCAL ROLE anna_business_runtime;
SELECT set_config('anna.tenant_id','21000000-0000-4000-8000-000000000005',true),set_config('anna.actor_id','21000000-0000-4000-8000-000000000001',true);
SELECT * FROM business.run_financial_command('obligation_create','21000000-0000-4000-8000-000000000011',
 '{"direction":"receivable","company_id":"21000000-0000-4000-8000-000000000007","counterparty_id":"21000000-0000-4000-8000-000000000008","contract_id":null,"revision":null,"title":"Recebível fictício","reference":"FIX-CONTINUIDADE","amount":"100.01","issued_on":"2026-01-01","first_due":"2026-01-01","count":1}'::jsonb);
SELECT * FROM business.run_fiscal_command('ged_create','21000000-0000-4000-8000-000000000012',
 '{"company_id":"21000000-0000-4000-8000-000000000007","party_id":"21000000-0000-4000-8000-000000000008","category":"operational","title":"Documento fictício","reference":"FIX-PDF","issued_on":"2026-01-01","expires_on":null,"notes":"Sem valor legal"}'::jsonb);
SELECT * FROM business.run_fiscal_command('ged_upload','21000000-0000-4000-8000-000000000013',
 jsonb_build_object('id',(SELECT id FROM business.documents),'filename','fixture.pdf','content',encode(convert_to('%PDF-1.4 synthetic fixture only','UTF8'),'base64'),'note','Conteúdo fictício'));
COMMIT;
