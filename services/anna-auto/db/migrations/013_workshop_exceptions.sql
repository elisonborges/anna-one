-- Additive exception metadata on existing append-only workshop ledger. Existing action constraint remains intact.
ALTER TABLE anna_auto.pilot_workshop_events ADD COLUMN exception_action text CHECK(exception_action IN('cancel_os','reopen_os','correct_task'));
ALTER TABLE anna_auto.pilot_workshop_events ADD CONSTRAINT auto_exception_checkpoint CHECK(exception_action IS NULL OR (action='review' AND COALESCE(request->>'action'=exception_action,false) AND COALESCE(snapshot->'lastException'->>'action'=exception_action,false)));
