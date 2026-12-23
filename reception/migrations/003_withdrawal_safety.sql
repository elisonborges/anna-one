-- Additive: existing authorizations get revision 1; old active tickets without a captured revision remain historical and cannot be confirmed.
ALTER TABLE reception.autorizacoes_retirada ADD COLUMN policy_revision bigint NOT NULL DEFAULT 1 CHECK(policy_revision>0);
ALTER TABLE reception.liberacoes ADD COLUMN authorization_revision bigint CHECK(authorization_revision>0);
CREATE INDEX reception_liberacoes_org_student_idx ON reception.liberacoes(organization_id,aluno_id,status,expira_em);
CREATE TABLE reception.auditoria_administrativa (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES reception.usuarios(id),
 entity_type text NOT NULL CHECK(entity_type IN ('turmas','alunos','responsaveis','autorizacoes_retirada','usuario_organizacoes')),
 entity_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('registro','alteracao')),
 reason text NOT NULL CHECK(reason IN ('cadastro','registro_documental','documentacao_conferida','solicitacao_responsavel','alteracao_documental','seguranca','outro','revisao_documental','perfil_operacional')),
 details jsonb NOT NULL DEFAULT '{}'::jsonb,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX reception_auditoria_org_time_idx ON reception.auditoria_administrativa(organization_id,occurred_at DESC,id DESC);
ALTER TABLE reception.auditoria_administrativa ENABLE ROW LEVEL SECURITY;
ALTER TABLE reception.auditoria_administrativa FORCE ROW LEVEL SECURITY;
CREATE POLICY organization_scope ON reception.auditoria_administrativa USING (organization_id=reception.current_organization()) WITH CHECK (organization_id=reception.current_organization());
CREATE OR REPLACE FUNCTION reception.authorization_revision_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF ROW(NEW.autorizada,NEW.exige_conferencia,NEW.referencia_documental,NEW.valida_de,NEW.valida_ate,NEW.aluno_id,NEW.responsavel_id) IS DISTINCT FROM ROW(OLD.autorizada,OLD.exige_conferencia,OLD.referencia_documental,OLD.valida_de,OLD.valida_ate,OLD.aluno_id,OLD.responsavel_id) THEN
  NEW.policy_revision:=OLD.policy_revision+1;
 ELSE NEW.policy_revision:=OLD.policy_revision; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER authorization_revision_guard BEFORE UPDATE ON reception.autorizacoes_retirada FOR EACH ROW EXECUTE FUNCTION reception.authorization_revision_guard();
CREATE OR REPLACE FUNCTION reception.record_admin_audit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 org uuid:=reception.current_organization();
 actor uuid:=NULLIF(current_setting('reception.actor_id',true),'')::uuid;
 reason_code text:=NULLIF(current_setting('reception.audit_reason',true),'');
 details_json jsonb:='{}'::jsonb;
 entity uuid;
BEGIN
 IF actor IS NULL OR org IS NULL OR NEW.organization_id IS DISTINCT FROM org THEN RAISE EXCEPTION 'missing audited context' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='autorizacoes_retirada' THEN
   IF reason_code NOT IN ('registro_documental','documentacao_conferida','solicitacao_responsavel','alteracao_documental','seguranca','outro','revisao_documental') OR reason_code IS NULL THEN RAISE EXCEPTION 'authorization reason required' USING ERRCODE='23514'; END IF;
   entity:=NEW.id;
   details_json:=jsonb_build_object('autorizada',NEW.autorizada,'exige_conferencia',NEW.exige_conferencia,'revisao',NEW.policy_revision,'valida_de',NEW.valida_de,'valida_ate',NEW.valida_ate);
   IF TG_OP='UPDATE' THEN details_json:=details_json||jsonb_build_object('antes_autorizada',OLD.autorizada,'antes_revisao',OLD.policy_revision); END IF;
 ELSIF TG_TABLE_NAME='usuario_organizacoes' THEN
   entity:=NEW.usuario_id;reason_code:='perfil_operacional';
   details_json:=jsonb_build_object('perfil',NEW.perfil,'ativo',NEW.ativo);
   IF TG_OP='UPDATE' THEN details_json:=details_json||jsonb_build_object('antes_perfil',OLD.perfil,'antes_ativo',OLD.ativo); END IF;
 ELSE
   entity:=NEW.id;reason_code:='cadastro';
 END IF;
 INSERT INTO reception.auditoria_administrativa(organization_id,actor_id,entity_type,entity_id,action,reason,details)
 VALUES(org,actor,TG_TABLE_NAME,entity,CASE WHEN TG_OP='INSERT' THEN 'registro' ELSE 'alteracao' END,reason_code,details_json);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION reception.authorization_revision_guard(),reception.record_admin_audit() FROM PUBLIC;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['turmas','alunos','responsaveis','autorizacoes_retirada','usuario_organizacoes'] LOOP
  EXECUTE format('CREATE TRIGGER audit_admin_event AFTER INSERT OR UPDATE ON reception.%I FOR EACH ROW EXECUTE FUNCTION reception.record_admin_audit()',t);
 END LOOP;
END $$;
GRANT SELECT ON reception.auditoria_administrativa TO reception_runtime_v2;
