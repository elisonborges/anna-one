-- No content rows; verify only effective privilege boundaries.
SELECT rolname,rolcanlogin,rolsuper,rolcreaterole,rolcreatedb,rolbypassrls,
 pg_has_role(rolname,'neon_superuser','MEMBER') AS neon_admin,
 pg_has_role(rolname,'pg_read_all_data','MEMBER') AS global_read,
 pg_has_role(rolname,'pg_write_all_data','MEMBER') AS global_write
FROM pg_roles WHERE rolname='anna_central_runtime';
SELECT count(*) FILTER(WHERE has_table_privilege('anna_central_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')) AS accessible_classroom_relations
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='anna_classroom' AND c.relkind IN ('r','p','v','m');
SELECT has_table_privilege('anna_central_runtime','neon_auth."user"','SELECT') AS full_auth_user,
 has_column_privilege('anna_central_runtime','neon_auth."user"','id','SELECT') AS auth_id,
 has_table_privilege('anna_central_runtime','neon_auth.session','SELECT') AS auth_sessions,
 has_table_privilege('anna_central_runtime','neon_auth.account','SELECT') AS auth_accounts,
 has_table_privilege('anna_central_runtime','anna_audit.audit_logs','UPDATE,DELETE,TRUNCATE') AS mutable_audit,
 has_table_privilege('anna_central_runtime','business.license_allocations','INSERT,UPDATE,DELETE,TRUNCATE') AS mutating_business,
 has_function_privilege('anna_central_runtime','agenda_display.classroom_screen_feed(uuid,uuid,uuid)','EXECUTE') AS safe_classroom_feed,
 has_function_privilege('anna_central_runtime','business.master_decide_commercial(uuid,uuid,uuid,text,text,uuid)','EXECUTE') AS commercial_decide;
