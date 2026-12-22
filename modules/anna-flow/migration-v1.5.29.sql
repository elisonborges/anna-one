BEGIN;
CREATE TABLE IF NOT EXISTS flow_contingency_policies (
 unit_id bigint PRIMARY KEY REFERENCES flow_client_units(id),
 enabled boolean NOT NULL DEFAULT false,
 batch_limit integer NOT NULL DEFAULT 10 CHECK(batch_limit BETWEEN 1 AND 20),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS flow_contingency_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 batch_id uuid NOT NULL,
 device_id uuid NOT NULL REFERENCES flow_devices(id),
 unit_id bigint NOT NULL REFERENCES flow_client_units(id),
 service_id bigint NOT NULL,
 priority text NOT NULL CHECK(priority IN ('normal','preferencial')),
 ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 20),
 allocated_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 reconcile_until timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','synced','discarded')),
 local_issued_at timestamptz,
 resolved_at timestamptz,
 journey_id uuid UNIQUE,
 official_code text,
 FOREIGN KEY(service_id,unit_id) REFERENCES flow_client_services(id,unit_id),
 UNIQUE(device_id,batch_id,ordinal),
 CHECK(expires_at>allocated_at AND reconcile_until>expires_at),
 CHECK((status='reserved' AND resolved_at IS NULL AND journey_id IS NULL AND official_code IS NULL AND local_issued_at IS NULL)
 OR (status='synced' AND resolved_at IS NOT NULL AND journey_id IS NOT NULL AND official_code IS NOT NULL AND local_issued_at IS NOT NULL)
 OR (status='discarded' AND resolved_at IS NOT NULL AND journey_id IS NULL AND official_code IS NULL AND local_issued_at IS NULL))
);
ALTER TABLE flow_contingency_grants ADD COLUMN IF NOT EXISTS manual_issued_at timestamptz CHECK(manual_issued_at IS NULL OR (status='discarded' AND manual_issued_at BETWEEN allocated_at AND expires_at));
CREATE INDEX IF NOT EXISTS flow_contingency_device_pending ON flow_contingency_grants(device_id,status);
CREATE INDEX IF NOT EXISTS flow_contingency_unit_recent ON flow_contingency_grants(unit_id,allocated_at DESC);
COMMIT;
