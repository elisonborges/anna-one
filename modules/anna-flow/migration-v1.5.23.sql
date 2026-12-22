BEGIN;
CREATE TABLE IF NOT EXISTS flow_web_entry_policies (
 unit_id bigint PRIMARY KEY REFERENCES flow_client_units(id),
 enabled boolean NOT NULL DEFAULT false,
 mode varchar(12) NOT NULL DEFAULT 'onsite' CHECK(mode IN ('onsite','remote')),
 service_ids bigint[] NOT NULL DEFAULT '{}',
 weekdays smallint[] NOT NULL DEFAULT ARRAY[1,2,3,4,5]::smallint[] CHECK(cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
 opens_at time NOT NULL DEFAULT '08:00',
 closes_at time NOT NULL DEFAULT '17:00',
 daily_limit integer NOT NULL DEFAULT 100 CHECK(daily_limit BETWEEN 1 AND 1000),
 device_limit integer NOT NULL DEFAULT 1 CHECK(device_limit BETWEEN 1 AND 5),
 waiting_limit integer NOT NULL DEFAULT 100 CHECK(waiting_limit BETWEEN 1 AND 1000),
 onsite_minutes integer NOT NULL DEFAULT 5 CHECK(onsite_minutes BETWEEN 2 AND 30),
 remote_days integer NOT NULL DEFAULT 30 CHECK(remote_days BETWEEN 1 AND 30),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(opens_at < closes_at), CHECK(NOT enabled OR cardinality(service_ids)>0)
);
CREATE TABLE IF NOT EXISTS flow_web_entry_codes (
 unit_id bigint PRIMARY KEY REFERENCES flow_client_units(id),
 token_hash char(64) NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 mode varchar(12) NOT NULL CHECK(mode IN ('onsite','remote')),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 CHECK(expires_at>created_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS flow_digital_tickets_journey_origin ON flow_digital_tickets(journey_id,origin_unit_id);
CREATE TABLE IF NOT EXISTS flow_web_entry_requests (
 unit_id bigint NOT NULL REFERENCES flow_client_units(id),
 request_hash char(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 device_hash char(64) NOT NULL CHECK(device_hash ~ '^[a-f0-9]{64}$'),
 entry_day date NOT NULL,
 journey_id uuid NOT NULL UNIQUE,
 service_id bigint NOT NULL,
 priority varchar(16) NOT NULL CHECK(priority IN ('normal','preferencial')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(unit_id,request_hash),
 UNIQUE(request_hash),
 FOREIGN KEY(service_id,unit_id) REFERENCES flow_client_services(id,unit_id),
 FOREIGN KEY(journey_id,unit_id) REFERENCES flow_digital_tickets(journey_id,origin_unit_id)
);
CREATE INDEX IF NOT EXISTS flow_web_entry_requests_day ON flow_web_entry_requests(unit_id,entry_day,device_hash);
COMMIT;
