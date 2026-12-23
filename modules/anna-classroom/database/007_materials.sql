-- v0.3.4: biblioteca pedagógica privada, sem cópias de ficheiros nem custos de armazenamento.
CREATE TABLE IF NOT EXISTS anna_classroom.materials (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL,
 class_id uuid NOT NULL,
 teaching_assignment_id uuid,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 150),
 kind text NOT NULL CHECK(kind IN ('text','link','ebook','video')),
 description text NOT NULL CHECK(length(description)<=5000),
 url text CHECK(url IS NULL OR length(url)<=2048),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','pending','published','withdrawn')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_by uuid NOT NULL, changed_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), changed_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz,
 FOREIGN KEY(class_id,institution_id) REFERENCES anna_classroom.classes(id,institution_id) ON DELETE RESTRICT,
 FOREIGN KEY(teaching_assignment_id,institution_id,class_id) REFERENCES anna_classroom.teacher_assignments(id,institution_id,class_id) ON DELETE RESTRICT,
 UNIQUE(id,institution_id)
);
CREATE INDEX IF NOT EXISTS classroom_materials_scope ON anna_classroom.materials(institution_id,class_id,state,changed_at DESC);
CREATE TABLE IF NOT EXISTS anna_classroom.material_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 institution_id uuid NOT NULL, material_id uuid NOT NULL,
 actor_id uuid NOT NULL, action text NOT NULL CHECK(action IN ('created','edited','submitted','returned','published','withdrawn')),
 version integer NOT NULL, snapshot jsonb NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(material_id,institution_id) REFERENCES anna_classroom.materials(id,institution_id) ON DELETE RESTRICT,
 UNIQUE(material_id,version)
);
CREATE OR REPLACE FUNCTION anna_classroom.valid_material(p_title text,p_kind text,p_description text,p_url text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=''
AS $$
 SELECT COALESCE(length(btrim(p_title)) BETWEEN 1 AND 150 AND length(p_description)<=5000 AND
 ( (p_kind='text' AND length(btrim(p_description))>0 AND p_url IS NULL)
 OR (p_kind IN ('link','ebook','video') AND length(p_url)<=2048 AND
 p_url ~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?([/?#][^[:space:][:cntrl:]]*)?$' AND strpos(p_url,chr(92))=0) ),false)
$$;
CREATE OR REPLACE FUNCTION anna_classroom.can_access_material(p_actor uuid,p_inst uuid,p_material uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT EXISTS(SELECT 1 FROM anna_classroom.materials m WHERE m.id=p_material AND m.institution_id=p_inst
 AND (anna_classroom.can_manage_institution(p_actor,p_inst) OR anna_classroom.can_plan_lesson(p_actor,p_inst,m.class_id,m.teaching_assignment_id)))
$$;
CREATE OR REPLACE FUNCTION anna_classroom.save_material(p_actor uuid,p_inst uuid,p_id uuid,p_class uuid,p_assignment uuid,p_title text,p_kind text,p_description text,p_url text,p_version integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE m anna_classroom.materials%ROWTYPE; event_name text;
BEGIN
 IF NOT anna_classroom.valid_material(p_title,p_kind,p_description,p_url) OR p_version IS NULL THEN RETURN NULL; END IF;
 IF p_id IS NULL THEN
  IF p_version<>0 OR NOT anna_classroom.can_plan_lesson(p_actor,p_inst,p_class,p_assignment) THEN RETURN NULL; END IF;
  INSERT INTO anna_classroom.materials(institution_id,class_id,teaching_assignment_id,title,kind,description,url,created_by,changed_by)
  VALUES(p_inst,p_class,p_assignment,btrim(p_title),p_kind,p_description,p_url,p_actor,p_actor) RETURNING * INTO m;
  event_name='created';
 ELSE
  SELECT * INTO m FROM anna_classroom.materials WHERE id=p_id AND institution_id=p_inst FOR UPDATE;
  IF NOT FOUND OR m.state<>'draft' OR m.version<>p_version OR NOT anna_classroom.can_access_material(p_actor,p_inst,p_id)
  OR m.class_id IS DISTINCT FROM p_class OR m.teaching_assignment_id IS DISTINCT FROM p_assignment THEN RETURN NULL; END IF;
  UPDATE anna_classroom.materials SET title=btrim(p_title),kind=p_kind,description=p_description,url=p_url,
  version=version+1,changed_by=p_actor,changed_at=clock_timestamp() WHERE id=p_id AND institution_id=p_inst RETURNING * INTO m;
  event_name='edited';
 END IF;
 INSERT INTO anna_classroom.material_history(institution_id,material_id,actor_id,action,version,snapshot)
 VALUES(p_inst,m.id,p_actor,event_name,m.version,to_jsonb(m));
 RETURN m.id;
END $$;
CREATE OR REPLACE FUNCTION anna_classroom.transition_material(p_actor uuid,p_inst uuid,p_id uuid,p_action text,p_version integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE m anna_classroom.materials%ROWTYPE; next_state text; event_name text; admin boolean;
BEGIN
 SELECT * INTO m FROM anna_classroom.materials WHERE id=p_id AND institution_id=p_inst FOR UPDATE;
 IF NOT FOUND OR m.version IS DISTINCT FROM p_version OR NOT anna_classroom.can_access_material(p_actor,p_inst,p_id) THEN RETURN NULL; END IF;
 admin=anna_classroom.can_manage_institution(p_actor,p_inst);
 IF p_action='submit' AND m.state='draft' THEN next_state='pending';event_name='submitted';
 ELSIF admin AND p_action='return' AND m.state='pending' THEN next_state='draft';event_name='returned';
 ELSIF admin AND p_action='publish' AND m.state IN ('draft','pending','withdrawn') THEN next_state='published';event_name='published';
 ELSIF admin AND p_action='withdraw' AND m.state='published' THEN next_state='withdrawn';event_name='withdrawn';
 ELSE RETURN NULL; END IF;
 UPDATE anna_classroom.materials SET state=next_state,version=version+1,changed_by=p_actor,changed_at=clock_timestamp(),
 published_at=CASE WHEN next_state='published' THEN clock_timestamp() ELSE published_at END
 WHERE id=p_id AND institution_id=p_inst RETURNING * INTO m;
 INSERT INTO anna_classroom.material_history(institution_id,material_id,actor_id,action,version,snapshot)
 VALUES(p_inst,m.id,p_actor,event_name,m.version,to_jsonb(m));
 RETURN m.version;
END $$;
CREATE OR REPLACE FUNCTION anna_classroom.student_materials(p_actor uuid,p_inst uuid,p_search text,p_offset integer)
RETURNS TABLE(id uuid,title text,kind text,description text,url text,class_name text,subject text,published_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT m.id,m.title,m.kind,m.description,m.url,c.name,COALESCE(ta.subject,'Material institucional'),m.published_at
 FROM anna_classroom.materials m JOIN anna_classroom.classes c ON c.id=m.class_id AND c.institution_id=m.institution_id
 LEFT JOIN anna_classroom.teacher_assignments ta ON ta.id=m.teaching_assignment_id AND ta.institution_id=m.institution_id
 WHERE m.institution_id=p_inst AND m.state='published'
 AND EXISTS(SELECT 1 FROM anna_classroom.enrollments e WHERE e.institution_id=p_inst AND e.class_id=m.class_id AND e.student_id=anna_classroom.current_student(p_actor,p_inst))
 AND strpos(lower(concat_ws(' ',m.title,c.name,ta.subject,m.kind)),lower(COALESCE(p_search,'')))>0
 ORDER BY m.published_at DESC,m.id LIMIT 51 OFFSET GREATEST(0,LEAST(COALESCE(p_offset,0),100000))
$$;
REVOKE ALL ON TABLE anna_classroom.materials,anna_classroom.material_history FROM PUBLIC,classroom_api_service;
GRANT SELECT ON TABLE anna_classroom.materials,anna_classroom.material_history TO classroom_api_service;
REVOKE ALL ON FUNCTION anna_classroom.valid_material(text,text,text,text),anna_classroom.can_access_material(uuid,uuid,uuid),anna_classroom.save_material(uuid,uuid,uuid,uuid,uuid,text,text,text,text,integer),anna_classroom.transition_material(uuid,uuid,uuid,text,integer),anna_classroom.student_materials(uuid,uuid,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_classroom.can_access_material(uuid,uuid,uuid),anna_classroom.save_material(uuid,uuid,uuid,uuid,uuid,text,text,text,text,integer),anna_classroom.transition_material(uuid,uuid,uuid,text,integer),anna_classroom.student_materials(uuid,uuid,text,integer) TO classroom_api_service;
