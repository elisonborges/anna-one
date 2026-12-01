-- Diário de Classe: confirmação docente independente da revisão editorial.
-- Aplicar somente após aprovação de implantação. Não converte registros antigos.
BEGIN;
CREATE TABLE IF NOT EXISTS public.agenda_class_diary (
  entry_id uuid PRIMARY KEY REFERENCES public.agenda_daily_entries(id) ON DELETE RESTRICT,
  confirmed_by uuid NOT NULL REFERENCES public.app_users(id),
  lesson_count integer NOT NULL CHECK (lesson_count BETWEEN 1 AND 20),
  taught_content text NOT NULL CHECK (length(btrim(taught_content)) BETWEEN 1 AND 24000),
  source_updated_at timestamptz NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.agenda_class_diary_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES public.agenda_class_diary(entry_id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES public.app_users(id),
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agenda_class_diary_history_entry_idx ON public.agenda_class_diary_history(entry_id,created_at);
ALTER TABLE public.agenda_class_diary ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_class_diary_history ENABLE ROW LEVEL SECURITY;
COMMIT;
