-- Additive. No existing release or authorization is changed.
CREATE TABLE reception.configuracao_conferencia(
 organization_id uuid PRIMARY KEY DEFAULT reception.current_organization(),
 enabled boolean NOT NULL DEFAULT false,
 minutes int NOT NULL DEFAULT 15 CHECK(minutes BETWEEN 5 AND 30),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_by uuid NOT NULL REFERENCES reception.usuarios(id),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE reception.conferencias_adicionais(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL DEFAULT reception.current_organization(),
 aluno_id uuid NOT NULL,responsavel_id uuid NOT NULL,autorizacao_id uuid NOT NULL,
 policy_revision bigint NOT NULL CHECK(policy_revision>0),
 config_revision bigint NOT NULL CHECK(config_revision>0),
 requested_by uuid NOT NULL REFERENCES reception.usuarios(id),
 motivo text NOT NULL CHECK(length(motivo) BETWEEN 1 AND 500),
 status text NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente','aprovada','negada','consumida','cancelada')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),request_until timestamptz NOT NULL,
 reviewed_by uuid REFERENCES reception.usuarios(id),reviewed_at timestamptz,approval_until timestamptz,
 decision_reason text CHECK(decision_reason IN ('identidade_documentacao_conferidas','identidade_nao_confirmada','documentacao_insuficiente','seguranca','solicitacao_cancelada','outro')),
 consumed_at timestamptz,
 UNIQUE(organization_id,id),
 UNIQUE(organization_id,id,autorizacao_id,aluno_id,responsavel_id,policy_revision),
 FOREIGN KEY(organization_id,autorizacao_id,aluno_id,responsavel_id) REFERENCES reception.autorizacoes_retirada(organization_id,id,aluno_id,responsavel_id),
 CHECK(request_until>created_at),
 CHECK((status='pendente' AND reviewed_by IS NULL AND reviewed_at IS NULL AND approval_until IS NULL AND consumed_at IS NULL AND decision_reason IS NULL)
 OR(status IN ('aprovada','consumida') AND reviewed_by IS NOT NULL AND reviewed_by<>requested_by AND reviewed_at IS NOT NULL AND approval_until>reviewed_at AND decision_reason='identidade_documentacao_conferidas' AND ((status='consumida')=(consumed_at IS NOT NULL)))
 OR(status IN ('negada','cancelada') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND approval_until IS NULL AND consumed_at IS NULL AND decision_reason IS NOT NULL))
);
ALTER TABLE reception.liberacoes ADD COLUMN conferencia_id uuid UNIQUE;
ALTER TABLE reception.liberacoes ADD FOREIGN KEY(organization_id,conferencia_id,autorizacao_id,aluno_id,responsavel_id,authorization_revision) REFERENCES reception.conferencias_adicionais(organization_id,id,autorizacao_id,aluno_id,responsavel_id,policy_revision);
ALTER TABLE reception.liberacoes ADD CHECK(conferencia_id IS NULL OR authorization_revision IS NOT NULL);
CREATE TABLE reception.conferencia_eventos(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id uuid NOT NULL DEFAULT reception.current_organization(),
 conferencia_id uuid,actor_id uuid NOT NULL REFERENCES reception.usuarios(id),
 action text NOT NULL CHECK(action IN ('solicitada','aprovada','negada','cancelada','consumida','configuracao')),
 reason text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organization_id,conferencia_id) REFERENCES reception.conferencias_adicionais(organization_id,id),
 CHECK((action='configuracao')=(conferencia_id IS NULL))
);
CREATE TABLE reception.ocorrencias(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL DEFAULT reception.current_organization(),
 liberacao_id uuid,actor_id uuid NOT NULL REFERENCES reception.usuarios(id),
 category text NOT NULL CHECK(category IN ('identidade_divergente','documentacao_divergente','responsavel_diferente','codigo_indisponivel','desistencia','falha_operacional','seguranca','outro')),
 blocked boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,id),
 FOREIGN KEY(organization_id,liberacao_id) REFERENCES reception.liberacoes(organization_id,id),
 CHECK(NOT blocked OR liberacao_id IS NOT NULL)
);
CREATE TABLE reception.ocorrencia_resolucoes(
 organization_id uuid NOT NULL DEFAULT reception.current_organization(),
 ocorrencia_id uuid NOT NULL,actor_id uuid NOT NULL REFERENCES reception.usuarios(id),
 reason text NOT NULL CHECK(reason IN ('encaminhada_administracao','procedimento_revisado','documentacao_regularizada','sem_acao_adicional','outro')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,ocorrencia_id),
 FOREIGN KEY(organization_id,ocorrencia_id) REFERENCES reception.ocorrencias(organization_id,id)
);
CREATE INDEX reception_conferencia_org_student_idx ON reception.conferencias_adicionais(organization_id,aluno_id,status,request_until);
CREATE INDEX reception_ocorrencias_org_time_idx ON reception.ocorrencias(organization_id,created_at DESC);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['configuracao_conferencia','conferencias_adicionais','conferencia_eventos','ocorrencias','ocorrencia_resolucoes'] LOOP
  EXECUTE format('ALTER TABLE reception.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE reception.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY organization_scope ON reception.%I USING (organization_id=reception.current_organization()) WITH CHECK (organization_id=reception.current_organization())',t);
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE ON reception.configuracao_conferencia,reception.conferencias_adicionais TO reception_runtime_v2;
GRANT SELECT,INSERT ON reception.conferencia_eventos,reception.ocorrencias,reception.ocorrencia_resolucoes TO reception_runtime_v2;
CREATE OR REPLACE FUNCTION reception.guard_conferencia_transition() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF ROW(NEW.id,NEW.organization_id,NEW.aluno_id,NEW.responsavel_id,NEW.autorizacao_id,NEW.policy_revision,NEW.config_revision,NEW.requested_by,NEW.motivo,NEW.created_at,NEW.request_until) IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.aluno_id,OLD.responsavel_id,OLD.autorizacao_id,OLD.policy_revision,OLD.config_revision,OLD.requested_by,OLD.motivo,OLD.created_at,OLD.request_until) THEN RAISE EXCEPTION 'immutable review identity' USING ERRCODE='23514'; END IF;
 IF NOT ((OLD.status='pendente' AND NEW.status IN ('aprovada','negada','cancelada')) OR (OLD.status='aprovada' AND NEW.status IN ('consumida','cancelada'))) THEN RAISE EXCEPTION 'invalid review transition' USING ERRCODE='23514'; END IF;
 IF NEW.status='consumida' AND ROW(NEW.reviewed_by,NEW.reviewed_at,NEW.approval_until,NEW.decision_reason) IS DISTINCT FROM ROW(OLD.reviewed_by,OLD.reviewed_at,OLD.approval_until,OLD.decision_reason) THEN RAISE EXCEPTION 'immutable approval' USING ERRCODE='23514'; END IF;
 IF NEW.status='consumida' AND OLD.approval_until<=clock_timestamp() THEN RAISE EXCEPTION 'approval expired' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_conferencia_transition BEFORE UPDATE ON reception.conferencias_adicionais FOR EACH ROW EXECUTE FUNCTION reception.guard_conferencia_transition();
CREATE OR REPLACE FUNCTION reception.guard_conferencia_config_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN RAISE EXCEPTION 'immutable organization' USING ERRCODE='23514'; END IF;
 NEW.revision:=OLD.revision+CASE WHEN ROW(NEW.enabled,NEW.minutes) IS DISTINCT FROM ROW(OLD.enabled,OLD.minutes) THEN 1 ELSE 0 END;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_conferencia_config_revision BEFORE UPDATE ON reception.configuracao_conferencia FOR EACH ROW EXECUTE FUNCTION reception.guard_conferencia_config_revision();
REVOKE ALL ON FUNCTION reception.guard_conferencia_transition(),reception.guard_conferencia_config_revision() FROM PUBLIC;
-- Database-level transition guard complements endpoint checks. Old rows are not rewritten.
CREATE OR REPLACE FUNCTION reception.guard_release_exception() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE policy record; review record; cfg record; active_student boolean;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.id,NEW.organization_id,NEW.aluno_id,NEW.responsavel_id,NEW.autorizacao_id,NEW.authorization_revision,NEW.conferencia_id,NEW.emitida_por,NEW.codigo_hash,NEW.motivo,NEW.criada_em,NEW.expira_em) IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.aluno_id,OLD.responsavel_id,OLD.autorizacao_id,OLD.authorization_revision,OLD.conferencia_id,OLD.emitida_por,OLD.codigo_hash,OLD.motivo,OLD.criada_em,OLD.expira_em) THEN RAISE EXCEPTION 'immutable release identity' USING ERRCODE='23514'; END IF;
  IF OLD.status<>'pendente' OR NEW.status NOT IN ('confirmada','cancelada','expirada') THEN RAISE EXCEPTION 'invalid release transition' USING ERRCODE='23514'; END IF;
  IF NEW.status<>'confirmada' THEN RETURN NEW; END IF;
 END IF;
 SELECT ar.policy_revision,ar.autorizada,ar.exige_conferencia,ar.valida_de,ar.valida_ate INTO policy FROM reception.autorizacoes_retirada ar WHERE ar.id=NEW.autorizacao_id;
 SELECT ativo INTO active_student FROM reception.alunos WHERE id=NEW.aluno_id;
 IF NOT FOUND OR active_student IS NOT TRUE OR policy.autorizada IS NOT TRUE OR NEW.authorization_revision IS DISTINCT FROM policy.policy_revision OR (policy.valida_de IS NOT NULL AND policy.valida_de>(clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date) OR (policy.valida_ate IS NOT NULL AND policy.valida_ate<(clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date) OR NEW.expira_em<=clock_timestamp() THEN RAISE EXCEPTION 'invalid current authorization' USING ERRCODE='23514'; END IF;
 IF policy.exige_conferencia THEN
  SELECT ca.status,ca.requested_by,ca.approval_until,ca.config_revision,ca.policy_revision INTO review FROM reception.conferencias_adicionais ca WHERE ca.id=NEW.conferencia_id;
  SELECT c.enabled,c.revision INTO cfg FROM reception.configuracao_conferencia c WHERE c.organization_id=NEW.organization_id;
  IF review.requested_by IS DISTINCT FROM NEW.emitida_por OR review.policy_revision IS DISTINCT FROM NEW.authorization_revision OR review.config_revision IS DISTINCT FROM cfg.revision OR cfg.enabled IS NOT TRUE OR review.approval_until IS NULL OR review.approval_until<=clock_timestamp() OR NEW.expira_em>review.approval_until OR (TG_OP='INSERT' AND review.status IS DISTINCT FROM 'aprovada') OR (TG_OP='UPDATE' AND review.status IS DISTINCT FROM 'consumida') THEN RAISE EXCEPTION 'invalid additional review' USING ERRCODE='23514'; END IF;
 ELSIF NEW.conferencia_id IS NOT NULL THEN RAISE EXCEPTION 'unexpected additional review' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_release_exception BEFORE INSERT OR UPDATE ON reception.liberacoes FOR EACH ROW EXECUTE FUNCTION reception.guard_release_exception();
REVOKE ALL ON FUNCTION reception.guard_release_exception() FROM PUBLIC;
