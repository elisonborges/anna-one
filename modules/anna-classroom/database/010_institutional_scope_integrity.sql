-- Classroom: integridade institucional adicional. Aplicar uma vez, após homologação.
-- Migração aditiva, mantém as chaves anteriores e os dados.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '45s';
CREATE UNIQUE INDEX IF NOT EXISTS "ao_scope_display_notices_institution_id" ON "anna_classroom"."display_notices" ("id", "institution_id");
CREATE UNIQUE INDEX IF NOT EXISTS "ao_scope_student_accounts_institution_id" ON "anna_classroom"."student_accounts" ("id", "institution_id");
CREATE UNIQUE INDEX IF NOT EXISTS "ao_scope_teacher_assignments_institution_id" ON "anna_classroom"."teacher_assignments" ("id", "institution_id");
ALTER TABLE "anna_classroom"."display_notice_history" ADD CONSTRAINT "ao_scope_display_notice_history_notice_id" FOREIGN KEY ("notice_id", "institution_id") REFERENCES "anna_classroom"."display_notices" ("id", "institution_id") ON UPDATE NO ACTION ON DELETE RESTRICT NOT VALID;
ALTER TABLE "anna_classroom"."student_account_history" ADD CONSTRAINT "ao_scope_student_account_history_link_id" FOREIGN KEY ("link_id", "institution_id") REFERENCES "anna_classroom"."student_accounts" ("id", "institution_id") ON UPDATE NO ACTION ON DELETE RESTRICT NOT VALID;
ALTER TABLE "anna_classroom"."teacher_assignment_history" ADD CONSTRAINT "ao_scope_teacher_assignment_history_assignment_id" FOREIGN KEY ("assignment_id", "institution_id") REFERENCES "anna_classroom"."teacher_assignments" ("id", "institution_id") ON UPDATE NO ACTION ON DELETE RESTRICT NOT VALID;
ALTER TABLE "anna_classroom"."display_notice_history" VALIDATE CONSTRAINT "ao_scope_display_notice_history_notice_id";
ALTER TABLE "anna_classroom"."student_account_history" VALIDATE CONSTRAINT "ao_scope_student_account_history_link_id";
ALTER TABLE "anna_classroom"."teacher_assignment_history" VALIDATE CONSTRAINT "ao_scope_teacher_assignment_history_assignment_id";
COMMIT;
