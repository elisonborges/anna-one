-- Proteção em profundidade; o proprietário continua sujeito à autorização no Worker.
-- Sem FORCE RLS: preserva o acesso do backend proprietário, como nas demais tabelas Agenda.
ALTER TABLE public.agenda_study_guides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_study_guide_subjects ENABLE ROW LEVEL SECURITY;
