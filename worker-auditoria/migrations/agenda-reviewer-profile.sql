-- Etapa 9: alterações aditivas, sem modificar perfis centrais existentes.
-- A função específica da Agenda só é válida em um vínculo técnico ativo,
-- com concessão individual vigente do módulo Agenda.
ALTER TABLE public.user_module_permissions ADD COLUMN IF NOT EXISTS agenda_reviewer boolean NOT NULL DEFAULT false;
ALTER TABLE public.agenda_study_guide_subjects ADD COLUMN IF NOT EXISTS editorial_review_history jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.agenda_communications_central ADD COLUMN IF NOT EXISTS editorial_review_history jsonb NOT NULL DEFAULT '[]'::jsonb;
