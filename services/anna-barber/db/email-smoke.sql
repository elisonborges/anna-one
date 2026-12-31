-- Execute on isolated validation branch only. The nested block rolls back all fixtures.
DO $smoke$
DECLARE o uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); claim uuid:=gen_random_uuid(); result jsonb; start_at timestamptz:=clock_timestamp()+interval '15 minutes'; local_at timestamp; start_min integer;
BEGIN
 BEGIN
 PERFORM set_config('anna_barber.organization_id',o::text,true);
 INSERT INTO anna_barber.units(organization_id,id,slug,display_name,public_enabled,reminder_minutes,reminder_email) VALUES(o,u,'email-'||left(u::text,8),'Synthetic only',true,30,true);
 INSERT INTO anna_barber.professionals(organization_id,unit_id,id,display_name) VALUES(o,u,p,'Synthetic only');
 local_at:=start_at AT TIME ZONE 'America/Sao_Paulo';start_min:=least(1437,extract(hour FROM local_at)::int*60+extract(minute FROM local_at)::int);
 INSERT INTO anna_barber.bookings(organization_id,unit_id,professional_id,id,request_id,request_hash,code,token_hash,day,start_minute,end_minute,blocked_end,total_cents,items,professional_name,customer_name,customer_phone,reminder_consent,status)
 VALUES(o,u,p,b,b,repeat('a',64),'ABCD0123',repeat('b',64),local_at::date,start_min,start_min+1,start_min+2,250,'[]'::jsonb,'Synthetic','Synthetic','5586999999999',false,'confirmed');
 IF anna_barber.email_budget(o,u,NULL,10) IS DISTINCT FROM false THEN RAISE EXCEPTION 'null budget allowed'; END IF;
 IF anna_barber.enroll_email(o,u,'ABCD0123',repeat('c',64),'test@example.invalid',repeat('d',64),3,5) IS NOT NULL THEN RAISE EXCEPTION 'wrong token'; END IF;
 IF anna_barber.enroll_email(o,u,'ABCD0123',repeat('b',64),'test@example.invalid',repeat('d',64),3,5) IS DISTINCT FROM b THEN RAISE EXCEPTION 'enrollment failed'; END IF;
 IF anna_barber.claim_email(o,u,claim,3,5) IS NOT NULL THEN RAISE EXCEPTION 'unverified claim'; END IF;
 UPDATE anna_barber.email_reminder_contacts SET verified_at=clock_timestamp() WHERE organization_id=o AND unit_id=u AND booking_id=b;
 IF anna_barber.claim_email(o,u,claim,3,5) IS DISTINCT FROM claim THEN RAISE EXCEPTION 'verified claim failed'; END IF;
 result:=anna_barber.begin_email(o,u,claim,repeat('e',64));
 IF result->>'email' IS DISTINCT FROM 'test@example.invalid' THEN RAISE EXCEPTION 'send projection failed'; END IF;
 IF anna_barber.claim_email(o,u,gen_random_uuid(),3,5) IS NOT NULL THEN RAISE EXCEPTION 'duplicate claim'; END IF;
 RAISE EXCEPTION USING ERRCODE='PZ001',MESSAGE='rollback synthetic fixture';
 EXCEPTION WHEN SQLSTATE 'PZ001' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM anna_barber.units WHERE id=u) OR EXISTS(SELECT 1 FROM anna_barber.email_reminder_contacts WHERE booking_id=b) THEN RAISE EXCEPTION 'fixture rollback failed'; END IF;
END $smoke$;
