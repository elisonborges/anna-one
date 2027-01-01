-- Capability for fictitious vehicle appointments. No customer PII or raw tokens.
CREATE TABLE anna_auto.pilot_booking_requests (
 organization_id uuid NOT NULL, unit_id uuid NOT NULL, id uuid NOT NULL, vehicle_id uuid NOT NULL,
 token_hash text NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 unit_version integer NOT NULL CHECK(unit_version>0), created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '24 hours'),
 revoked_at timestamptz, revoked_by uuid,
 service_day date, start_minute integer, category text,
 requested_at timestamptz, decision text CHECK(decision IN('approved','rejected')), decided_at timestamptz, decided_by uuid,
 appointment_id uuid,
 PRIMARY KEY(organization_id,unit_id,id),
 UNIQUE(organization_id,token_hash),
 FOREIGN KEY(organization_id,unit_id,vehicle_id) REFERENCES anna_auto.pilot_vehicles(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,appointment_id) REFERENCES anna_auto.pilot_appointments(organization_id,unit_id,id),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '25 hours'),
 CHECK((revoked_at IS NULL)=(revoked_by IS NULL)),
 CHECK((requested_at IS NULL)=(service_day IS NULL) AND (requested_at IS NULL)=(start_minute IS NULL) AND (requested_at IS NULL)=(category IS NULL)),
 CHECK(start_minute BETWEEN 480 AND 1050 AND start_minute%30=0),
 CHECK(category IN('evaluation','preventive','tires','electrical','parts','other')),
 CHECK((decision IS NULL)=(decided_at IS NULL) AND (decision IS NULL)=(decided_by IS NULL)),
 CHECK(decision IS NULL OR requested_at IS NOT NULL),
 CHECK((appointment_id IS NOT NULL)=(decision IS NOT DISTINCT FROM 'approved')),
 CHECK(appointment_id IS NULL OR appointment_id=id)
);
ALTER TABLE anna_auto.pilot_booking_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_auto.pilot_booking_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON anna_auto.pilot_booking_requests USING(organization_id::text=current_setting('anna_auto.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_auto.organization_id',true));
REVOKE ALL ON anna_auto.pilot_booking_requests FROM PUBLIC;
