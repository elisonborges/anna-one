-- v0.3.6: limit the dedicated Classroom API role to paths actually used.
-- No data mutation; no changes to the shared central Worker role.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON TABLE anna_classroom.classes,anna_classroom.students,anna_classroom.enrollments,anna_classroom.lessons FROM classroom_api_service;
GRANT SELECT ON TABLE anna_classroom.classes,anna_classroom.students,anna_classroom.enrollments,anna_classroom.lessons TO classroom_api_service;
GRANT INSERT(institution_id,name,school_year,created_by) ON anna_classroom.classes TO classroom_api_service;
GRANT INSERT(institution_id,display_name) ON anna_classroom.students TO classroom_api_service;
GRANT INSERT(institution_id,class_id,student_id) ON anna_classroom.enrollments TO classroom_api_service;
GRANT INSERT(institution_id,class_id,title,description,created_by,teaching_assignment_id) ON anna_classroom.lessons TO classroom_api_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA anna_classroom REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON TABLES FROM classroom_api_service;
