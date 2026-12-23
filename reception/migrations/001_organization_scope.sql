-- Production baseline was verified empty of school/operation records. Fail rather than assign legacy data.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM reception.turmas UNION ALL SELECT 1 FROM reception.alunos UNION ALL SELECT 1 FROM reception.responsaveis UNION ALL SELECT 1 FROM reception.autorizacoes_retirada UNION ALL SELECT 1 FROM reception.liberacoes UNION ALL SELECT 1 FROM reception.historico_operacoes) THEN
  RAISE EXCEPTION 'Existing school records require explicit institutional migration';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION reception.current_organization() RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog AS $$SELECT NULLIF(current_setting('reception.organization_id',true),'')::uuid$$;
CREATE TABLE reception.usuario_organizacoes (
 organization_id uuid NOT NULL DEFAULT reception.current_organization(),
 usuario_id uuid NOT NULL REFERENCES reception.usuarios(id),
 perfil text NOT NULL CHECK(perfil IN ('recepcao','apoio','portaria')),
 ativo boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid NOT NULL REFERENCES reception.usuarios(id),
 PRIMARY KEY(organization_id,usuario_id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['turmas','alunos','responsaveis','autorizacoes_retirada','liberacoes','historico_operacoes'] LOOP
  EXECUTE format('ALTER TABLE reception.%I ADD COLUMN organization_id uuid NOT NULL DEFAULT reception.current_organization()',t);
  EXECUTE format('ALTER TABLE reception.%I ADD UNIQUE(organization_id,id)',t);
 END LOOP;
END $$;
ALTER TABLE reception.turmas DROP CONSTRAINT turmas_identificacao_ano_letivo_turno_key, ADD UNIQUE(organization_id,identificacao,ano_letivo,turno);
ALTER TABLE reception.alunos DROP CONSTRAINT alunos_matricula_key, ADD UNIQUE(organization_id,matricula), ADD FOREIGN KEY(organization_id,turma_id) REFERENCES reception.turmas(organization_id,id);
ALTER TABLE reception.autorizacoes_retirada ADD FOREIGN KEY(organization_id,aluno_id) REFERENCES reception.alunos(organization_id,id), ADD FOREIGN KEY(organization_id,responsavel_id) REFERENCES reception.responsaveis(organization_id,id), ADD UNIQUE(organization_id,id,aluno_id,responsavel_id);
ALTER TABLE reception.liberacoes ADD FOREIGN KEY(organization_id,aluno_id) REFERENCES reception.alunos(organization_id,id), ADD FOREIGN KEY(organization_id,responsavel_id) REFERENCES reception.responsaveis(organization_id,id), ADD FOREIGN KEY(organization_id,autorizacao_id,aluno_id,responsavel_id) REFERENCES reception.autorizacoes_retirada(organization_id,id,aluno_id,responsavel_id);
ALTER TABLE reception.historico_operacoes ADD FOREIGN KEY(organization_id,liberacao_id) REFERENCES reception.liberacoes(organization_id,id);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['turmas','alunos','responsaveis','autorizacoes_retirada','liberacoes','historico_operacoes','usuario_organizacoes'] LOOP
  EXECUTE format('ALTER TABLE reception.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE reception.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY organization_scope ON reception.%I USING (organization_id=reception.current_organization()) WITH CHECK (organization_id=reception.current_organization())',t);
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION reception.current_organization() FROM PUBLIC;
GRANT USAGE ON SCHEMA reception TO reception_runtime_v2;
GRANT EXECUTE ON FUNCTION reception.current_organization() TO reception_runtime_v2;
GRANT SELECT,INSERT ON reception.usuarios TO reception_runtime_v2;
GRANT SELECT,INSERT,UPDATE ON reception.usuario_organizacoes,reception.turmas,reception.alunos,reception.responsaveis,reception.autorizacoes_retirada,reception.liberacoes TO reception_runtime_v2;
GRANT SELECT,INSERT ON reception.historico_operacoes TO reception_runtime_v2;
