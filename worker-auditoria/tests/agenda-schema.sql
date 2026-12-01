-- Esquema de homologação, extraído de metadados do Neon; exclusivamente banco descartável.
CREATE SEQUENCE institution_client_code_seq;
CREATE TABLE public.agenda_communications_central (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "institution_id" uuid NOT NULL,
  "author_id" uuid NOT NULL,
  "content" jsonb NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.agenda_daily_entries (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "assignment_id" uuid NOT NULL,
  "author_id" uuid NOT NULL,
  "agenda_date" date NOT NULL,
  "content" jsonb NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "review_content" jsonb,
  "reviewer_id" uuid,
  "review_note" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.agenda_daily_entry_history (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "entry_id" uuid NOT NULL,
  "actor_id" uuid NOT NULL,
  "snapshot" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.agenda_distribution (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "institution_id" uuid NOT NULL,
  "document_id" uuid NOT NULL,
  "created_by" uuid NOT NULL,
  "recipient_id" uuid NOT NULL,
  "scheduled_at" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "attempted_at" timestamp with time zone,
  "sent_at" timestamp with time zone,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.agenda_editorial_delivery (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "institution_id" uuid NOT NULL,
  "job_id" uuid NOT NULL,
  "recipient_id" uuid NOT NULL,
  "created_by" uuid NOT NULL,
  "scheduled_at" timestamp with time zone NOT NULL,
  "cancelled_at" timestamp with time zone,
  "read_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.agenda_notifications (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "institution_id" uuid NOT NULL,
  "recipient_id" uuid NOT NULL,
  "guide_id" uuid NOT NULL,
  "event_key" text NOT NULL,
  "title" text NOT NULL,
  "message" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "read_at" timestamp with time zone,
  "email_sent_at" timestamp with time zone,
  "email_attempt_at" timestamp with time zone,
  "email_attempts" integer DEFAULT 0 NOT NULL,
  "email_error" text
);
CREATE TABLE public.agenda_print_events (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL,
  "actor_id" uuid NOT NULL,
  "copies" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.agenda_print_jobs (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "institution_id" uuid NOT NULL,
  "approved_by" uuid NOT NULL,
  "grade" text NOT NULL,
  "classroom" text NOT NULL,
  "agenda_date" date NOT NULL,
  "snapshot" jsonb NOT NULL,
  "copies" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.agenda_study_guide_subjects (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "guide_id" uuid NOT NULL,
  "subject" text NOT NULL,
  "exam_date" date,
  "teacher_user_id" uuid NOT NULL,
  "topics" text DEFAULT ''::text NOT NULL,
  "materials" text DEFAULT ''::text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.agenda_study_guides (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "institution_id" uuid NOT NULL,
  "grade" text NOT NULL,
  "classroom" text DEFAULT ''::text NOT NULL,
  "title" text NOT NULL,
  "period" text DEFAULT ''::text NOT NULL,
  "academic_year" integer NOT NULL,
  "deadline" date,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.agenda_teaching_assignments (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "institution_id" uuid NOT NULL,
  "teacher_user_id" uuid NOT NULL,
  "academic_year" integer NOT NULL,
  "grade" text NOT NULL,
  "classroom" text DEFAULT ''::text NOT NULL,
  "subject" text NOT NULL,
  "active" boolean DEFAULT true NOT NULL
);
CREATE TABLE public.app_users (
  "id" uuid NOT NULL,
  "email" text,
  "display_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.institution_modules (
  "institution_id" uuid NOT NULL,
  "module_id" uuid NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL
);
CREATE TABLE public.institutions (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "parent_institution_id" uuid,
  "client_code" text DEFAULT ('CLI-'::text || lpad((nextval('institution_client_code_seq'::regclass))::text, 8, '0'::text)) NOT NULL,
  "group_id" uuid,
  "organization_kind" text DEFAULT 'independent'::text NOT NULL
);
CREATE TABLE public.memberships (
  "institution_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role" text NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.modules (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "status" text DEFAULT 'planned'::text NOT NULL
);
CREATE TABLE public.platform_admins (
  "user_id" uuid NOT NULL
);
CREATE TABLE public.user_module_permissions (
  "institution_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "module_id" uuid NOT NULL,
  "enabled" boolean DEFAULT false NOT NULL,
  "granted_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE public.agenda_communications_central ADD CONSTRAINT "agenda_communications_central_author_id_fkey" FOREIGN KEY (author_id) REFERENCES app_users(id);
ALTER TABLE public.agenda_communications_central ADD CONSTRAINT "agenda_communications_central_institution_id_fkey" FOREIGN KEY (institution_id) REFERENCES institutions(id);
ALTER TABLE public.agenda_communications_central ADD CONSTRAINT "agenda_communications_central_pkey" PRIMARY KEY (id);
ALTER TABLE public.agenda_communications_central ADD CONSTRAINT "agenda_communications_central_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'review'::text, 'approved'::text])));
ALTER TABLE public.agenda_daily_entries ADD CONSTRAINT "agenda_daily_entries_assignment_id_agenda_date_key" UNIQUE (assignment_id, agenda_date);
ALTER TABLE public.agenda_daily_entries ADD CONSTRAINT "agenda_daily_entries_assignment_id_fkey" FOREIGN KEY (assignment_id) REFERENCES agenda_teaching_assignments(id);
ALTER TABLE public.agenda_daily_entries ADD CONSTRAINT "agenda_daily_entries_author_id_fkey" FOREIGN KEY (author_id) REFERENCES app_users(id);
ALTER TABLE public.agenda_daily_entries ADD CONSTRAINT "agenda_daily_entries_content_check" CHECK ((jsonb_typeof(content) = 'object'::text));
ALTER TABLE public.agenda_daily_entries ADD CONSTRAINT "agenda_daily_entries_pkey" PRIMARY KEY (id);
ALTER TABLE public.agenda_daily_entries ADD CONSTRAINT "agenda_daily_entries_reviewer_id_fkey" FOREIGN KEY (reviewer_id) REFERENCES app_users(id);
ALTER TABLE public.agenda_daily_entries ADD CONSTRAINT "agenda_daily_entries_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'submitted'::text, 'needs_clarification'::text, 'approved'::text])));
ALTER TABLE public.agenda_daily_entry_history ADD CONSTRAINT "agenda_daily_entry_history_actor_id_fkey" FOREIGN KEY (actor_id) REFERENCES app_users(id);
ALTER TABLE public.agenda_daily_entry_history ADD CONSTRAINT "agenda_daily_entry_history_entry_id_fkey" FOREIGN KEY (entry_id) REFERENCES agenda_daily_entries(id);
ALTER TABLE public.agenda_daily_entry_history ADD CONSTRAINT "agenda_daily_entry_history_pkey" PRIMARY KEY (id);
ALTER TABLE public.agenda_distribution ADD CONSTRAINT "agenda_distribution_created_by_fkey" FOREIGN KEY (created_by) REFERENCES app_users(id);
ALTER TABLE public.agenda_distribution ADD CONSTRAINT "agenda_distribution_document_id_fkey" FOREIGN KEY (document_id) REFERENCES agenda_communications_central(id);
ALTER TABLE public.agenda_distribution ADD CONSTRAINT "agenda_distribution_document_id_recipient_id_key" UNIQUE (document_id, recipient_id);
ALTER TABLE public.agenda_distribution ADD CONSTRAINT "agenda_distribution_institution_id_fkey" FOREIGN KEY (institution_id) REFERENCES institutions(id);
ALTER TABLE public.agenda_distribution ADD CONSTRAINT "agenda_distribution_pkey" PRIMARY KEY (id);
ALTER TABLE public.agenda_distribution ADD CONSTRAINT "agenda_distribution_recipient_id_fkey" FOREIGN KEY (recipient_id) REFERENCES app_users(id);
ALTER TABLE public.agenda_distribution ADD CONSTRAINT "agenda_distribution_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'cancelled'::text, 'sending'::text, 'sent'::text, 'failed'::text])));
ALTER TABLE public.agenda_editorial_delivery ADD CONSTRAINT "agenda_editorial_delivery_created_by_fkey" FOREIGN KEY (created_by) REFERENCES app_users(id);
ALTER TABLE public.agenda_editorial_delivery ADD CONSTRAINT "agenda_editorial_delivery_institution_id_fkey" FOREIGN KEY (institution_id) REFERENCES institutions(id);
ALTER TABLE public.agenda_editorial_delivery ADD CONSTRAINT "agenda_editorial_delivery_job_id_fkey" FOREIGN KEY (job_id) REFERENCES agenda_print_jobs(id);
ALTER TABLE public.agenda_editorial_delivery ADD CONSTRAINT "agenda_editorial_delivery_job_id_recipient_id_key" UNIQUE (job_id, recipient_id);
ALTER TABLE public.agenda_editorial_delivery ADD CONSTRAINT "agenda_editorial_delivery_pkey" PRIMARY KEY (id);
ALTER TABLE public.agenda_editorial_delivery ADD CONSTRAINT "agenda_editorial_delivery_recipient_id_fkey" FOREIGN KEY (recipient_id) REFERENCES app_users(id);
ALTER TABLE public.agenda_notifications ADD CONSTRAINT "agenda_notifications_guide_id_fkey" FOREIGN KEY (guide_id) REFERENCES agenda_study_guides(id) ON DELETE CASCADE;
ALTER TABLE public.agenda_notifications ADD CONSTRAINT "agenda_notifications_institution_id_fkey" FOREIGN KEY (institution_id) REFERENCES institutions(id) ON DELETE CASCADE;
ALTER TABLE public.agenda_notifications ADD CONSTRAINT "agenda_notifications_institution_id_recipient_id_event_key_key" UNIQUE (institution_id, recipient_id, event_key);
ALTER TABLE public.agenda_notifications ADD CONSTRAINT "agenda_notifications_pkey" PRIMARY KEY (id);
ALTER TABLE public.agenda_notifications ADD CONSTRAINT "agenda_notifications_recipient_id_fkey" FOREIGN KEY (recipient_id) REFERENCES app_users(id);
ALTER TABLE public.agenda_print_events ADD CONSTRAINT "agenda_print_events_actor_id_fkey" FOREIGN KEY (actor_id) REFERENCES app_users(id);
ALTER TABLE public.agenda_print_events ADD CONSTRAINT "agenda_print_events_copies_check" CHECK (((copies >= 1) AND (copies <= 500)));
ALTER TABLE public.agenda_print_events ADD CONSTRAINT "agenda_print_events_job_id_fkey" FOREIGN KEY (job_id) REFERENCES agenda_print_jobs(id);
ALTER TABLE public.agenda_print_events ADD CONSTRAINT "agenda_print_events_pkey" PRIMARY KEY (id);
ALTER TABLE public.agenda_print_jobs ADD CONSTRAINT "agenda_print_jobs_approved_by_fkey" FOREIGN KEY (approved_by) REFERENCES app_users(id);
ALTER TABLE public.agenda_print_jobs ADD CONSTRAINT "agenda_print_jobs_copies_check" CHECK (((copies >= 1) AND (copies <= 500)));
ALTER TABLE public.agenda_print_jobs ADD CONSTRAINT "agenda_print_jobs_institution_id_fkey" FOREIGN KEY (institution_id) REFERENCES institutions(id);
ALTER TABLE public.agenda_print_jobs ADD CONSTRAINT "agenda_print_jobs_pkey" PRIMARY KEY (id);
ALTER TABLE public.agenda_study_guide_subjects ADD CONSTRAINT "agenda_study_guide_subjects_guide_id_fkey" FOREIGN KEY (guide_id) REFERENCES agenda_study_guides(id) ON DELETE CASCADE;
ALTER TABLE public.agenda_study_guide_subjects ADD CONSTRAINT "agenda_study_guide_subjects_pkey" PRIMARY KEY (id);
ALTER TABLE public.agenda_study_guide_subjects ADD CONSTRAINT "agenda_study_guide_subjects_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'submitted'::text, 'revision'::text, 'approved'::text])));
ALTER TABLE public.agenda_study_guide_subjects ADD CONSTRAINT "agenda_study_guide_subjects_teacher_user_id_fkey" FOREIGN KEY (teacher_user_id) REFERENCES app_users(id);
ALTER TABLE public.agenda_study_guides ADD CONSTRAINT "agenda_study_guides_institution_id_fkey" FOREIGN KEY (institution_id) REFERENCES institutions(id) ON DELETE CASCADE;
ALTER TABLE public.agenda_study_guides ADD CONSTRAINT "agenda_study_guides_pkey" PRIMARY KEY (id);
ALTER TABLE public.agenda_study_guides ADD CONSTRAINT "agenda_study_guides_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'open'::text, 'review'::text, 'published'::text])));
ALTER TABLE public.agenda_teaching_assignments ADD CONSTRAINT "agenda_teaching_assignments_academic_year_check" CHECK (((academic_year >= 2020) AND (academic_year <= 2100)));
ALTER TABLE public.agenda_teaching_assignments ADD CONSTRAINT "agenda_teaching_assignments_institution_id_teacher_user_id__key" UNIQUE (institution_id, teacher_user_id, academic_year, grade, classroom, subject);
ALTER TABLE public.agenda_teaching_assignments ADD CONSTRAINT "agenda_teaching_assignments_institution_id_teacher_user_id_fkey" FOREIGN KEY (institution_id, teacher_user_id) REFERENCES memberships(institution_id, user_id);
ALTER TABLE public.agenda_teaching_assignments ADD CONSTRAINT "agenda_teaching_assignments_pkey" PRIMARY KEY (id);
ALTER TABLE public.app_users ADD CONSTRAINT "app_users_email_check" CHECK (((email IS NULL) OR (length(TRIM(BOTH FROM email)) > 3)));
ALTER TABLE public.app_users ADD CONSTRAINT "app_users_email_key" UNIQUE (email);
ALTER TABLE public.app_users ADD CONSTRAINT "app_users_pkey" PRIMARY KEY (id);
ALTER TABLE public.institution_modules ADD CONSTRAINT "institution_modules_institution_id_fkey" FOREIGN KEY (institution_id) REFERENCES institutions(id);
ALTER TABLE public.institution_modules ADD CONSTRAINT "institution_modules_module_id_fkey" FOREIGN KEY (module_id) REFERENCES modules(id);
ALTER TABLE public.institution_modules ADD CONSTRAINT "institution_modules_pkey" PRIMARY KEY (institution_id, module_id);
ALTER TABLE public.institutions ADD CONSTRAINT "institution_group_root_only" CHECK (((parent_institution_id IS NULL) OR (group_id IS NULL)));
ALTER TABLE public.institutions ADD CONSTRAINT "institutions_client_code_key" UNIQUE (client_code);
ALTER TABLE public.institutions ADD CONSTRAINT "institutions_name_check" CHECK (((length(TRIM(BOTH FROM name)) >= 2) AND (length(TRIM(BOTH FROM name)) <= 160)));
ALTER TABLE public.institutions ADD CONSTRAINT "institutions_organization_kind_check" CHECK ((organization_kind = ANY (ARRAY['independent'::text, 'matrix'::text, 'branch'::text])));
ALTER TABLE public.institutions ADD CONSTRAINT "institutions_parent_institution_id_fkey" FOREIGN KEY (parent_institution_id) REFERENCES institutions(id) ON DELETE RESTRICT;
ALTER TABLE public.institutions ADD CONSTRAINT "institutions_pkey" PRIMARY KEY (id);
ALTER TABLE public.institutions ADD CONSTRAINT "institutions_slug_check" CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text));
ALTER TABLE public.institutions ADD CONSTRAINT "institutions_slug_key" UNIQUE (slug);
ALTER TABLE public.institutions ADD CONSTRAINT "institutions_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text])));
ALTER TABLE public.memberships ADD CONSTRAINT "memberships_institution_id_fkey" FOREIGN KEY (institution_id) REFERENCES institutions(id);
ALTER TABLE public.memberships ADD CONSTRAINT "memberships_pkey" PRIMARY KEY (institution_id, user_id);
ALTER TABLE public.memberships ADD CONSTRAINT "memberships_role_check" CHECK ((role = ANY (ARRAY['institution_admin'::text, 'manager'::text, 'teacher'::text, 'technician'::text])));
ALTER TABLE public.memberships ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY (user_id) REFERENCES app_users(id);
ALTER TABLE public.modules ADD CONSTRAINT "modules_code_check" CHECK ((code ~ '^[a-z0-9_-]+$'::text));
ALTER TABLE public.modules ADD CONSTRAINT "modules_code_key" UNIQUE (code);
ALTER TABLE public.modules ADD CONSTRAINT "modules_pkey" PRIMARY KEY (id);
ALTER TABLE public.modules ADD CONSTRAINT "modules_status_check" CHECK ((status = ANY (ARRAY['planned'::text, 'available'::text, 'retired'::text])));
ALTER TABLE public.platform_admins ADD CONSTRAINT "platform_admins_pkey" PRIMARY KEY (user_id);
ALTER TABLE public.platform_admins ADD CONSTRAINT "platform_admins_user_id_fkey" FOREIGN KEY (user_id) REFERENCES app_users(id);
ALTER TABLE public.user_module_permissions ADD CONSTRAINT "user_module_permissions_granted_by_fkey" FOREIGN KEY (granted_by) REFERENCES app_users(id);
ALTER TABLE public.user_module_permissions ADD CONSTRAINT "user_module_permissions_institution_id_user_id_fkey" FOREIGN KEY (institution_id, user_id) REFERENCES memberships(institution_id, user_id) ON DELETE CASCADE;
ALTER TABLE public.user_module_permissions ADD CONSTRAINT "user_module_permissions_module_id_fkey" FOREIGN KEY (module_id) REFERENCES modules(id) ON DELETE CASCADE;
ALTER TABLE public.user_module_permissions ADD CONSTRAINT "user_module_permissions_pkey" PRIMARY KEY (institution_id, user_id, module_id);
CREATE UNIQUE INDEX agenda_print_jobs_snapshot_idx ON public.agenda_print_jobs USING btree (institution_id, grade, classroom, agenda_date, md5((snapshot)::text));
