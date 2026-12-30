-- Voluntary loyalty cards. No financial credit, automatic promotions or telephone authentication.
CREATE TABLE anna_barber.loyalty_cards(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,id uuid NOT NULL,
 token_hash text NOT NULL CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 goal integer NOT NULL CHECK(goal BETWEEN 2 AND 50),benefit text NOT NULL CHECK(length(trim(benefit)) BETWEEN 2 AND 120),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '365 days',revoked_at timestamptz,
 PRIMARY KEY(organization_id,unit_id,id),UNIQUE(organization_id,unit_id,token_hash),
 FOREIGN KEY(organization_id,unit_id) REFERENCES anna_barber.units(organization_id,id)
);
CREATE TABLE anna_barber.loyalty_visits(
 organization_id uuid NOT NULL,unit_id uuid NOT NULL,card_id uuid NOT NULL,entry_id uuid NOT NULL,
 actor_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,unit_id,entry_id),
 FOREIGN KEY(organization_id,unit_id,card_id) REFERENCES anna_barber.loyalty_cards(organization_id,unit_id,id),
 FOREIGN KEY(organization_id,unit_id,entry_id) REFERENCES anna_barber.queue_entries(organization_id,unit_id,id)
);
ALTER TABLE anna_barber.loyalty_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_barber.loyalty_cards FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON anna_barber.loyalty_cards USING(organization_id::text=current_setting('anna_barber.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_barber.organization_id',true));
ALTER TABLE anna_barber.loyalty_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE anna_barber.loyalty_visits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON anna_barber.loyalty_visits USING(organization_id::text=current_setting('anna_barber.organization_id',true)) WITH CHECK(organization_id::text=current_setting('anna_barber.organization_id',true));
REVOKE ALL ON anna_barber.loyalty_cards,anna_barber.loyalty_visits FROM PUBLIC;
CREATE FUNCTION anna_barber.loyalty_card(p_org uuid,p_unit uuid,p_hash text,p_card uuid,p_entry uuid,p_actor uuid,p_action text,p_goal integer,p_benefit text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,anna_barber AS $$
DECLARE c anna_barber.loyalty_cards%ROWTYPE; v integer; u anna_barber.units%ROWTYPE;
BEGIN
 IF p_org::text IS DISTINCT FROM current_setting('anna_barber.organization_id',true) THEN RAISE EXCEPTION 'Scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM anna_barber.units WHERE organization_id=p_org AND id=p_unit;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_action IN ('issue','stamp') THEN
  IF NOT u.active OR p_actor IS NULL OR NOT EXISTS(SELECT 1 FROM anna_barber.queue_entries q JOIN LATERAL (SELECT state,items FROM anna_barber.attendance_revisions a WHERE a.organization_id=p_org AND a.unit_id=p_unit AND a.entry_id=q.id ORDER BY revision DESC LIMIT 1) a ON true WHERE q.organization_id=p_org AND q.unit_id=p_unit AND q.id=p_entry AND q.state='completed' AND a.state='closed' AND jsonb_array_length(a.items)>0) THEN RAISE EXCEPTION 'Closed attendance required' USING ERRCODE='40001'; END IF;
 END IF;
 IF p_action='issue' THEN
  INSERT INTO anna_barber.loyalty_cards(organization_id,unit_id,id,token_hash,goal,benefit,created_by) VALUES(p_org,p_unit,p_card,p_hash,p_goal,p_benefit,p_actor) ON CONFLICT(organization_id,unit_id,token_hash) DO NOTHING;
 END IF;
 SELECT * INTO c FROM anna_barber.loyalty_cards WHERE organization_id=p_org AND unit_id=p_unit AND token_hash=p_hash FOR UPDATE;
 IF NOT FOUND OR c.revoked_at IS NOT NULL OR c.expires_at<=clock_timestamp() THEN RETURN NULL; END IF;
 IF p_action IN ('issue','stamp') THEN
  IF p_action='issue' AND (c.goal<>p_goal OR c.benefit<>p_benefit OR NOT (c.id=p_card OR EXISTS(SELECT 1 FROM anna_barber.loyalty_visits WHERE organization_id=p_org AND unit_id=p_unit AND entry_id=p_entry AND card_id=c.id))) THEN RAISE EXCEPTION 'Card conflict' USING ERRCODE='40001'; END IF;
  INSERT INTO anna_barber.loyalty_visits(organization_id,unit_id,card_id,entry_id,actor_id) VALUES(p_org,p_unit,c.id,p_entry,p_actor) ON CONFLICT(organization_id,unit_id,entry_id) DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM anna_barber.loyalty_visits WHERE organization_id=p_org AND unit_id=p_unit AND entry_id=p_entry AND card_id=c.id) THEN RAISE EXCEPTION 'Visit already credited' USING ERRCODE='40001'; END IF;
 ELSIF p_action='revoke' THEN
  UPDATE anna_barber.loyalty_cards SET revoked_at=clock_timestamp() WHERE organization_id=p_org AND unit_id=p_unit AND id=c.id;
  RETURN jsonb_build_object('revoked',true);
 ELSIF p_action<>'read' THEN RAISE EXCEPTION 'Invalid action' USING ERRCODE='23514'; END IF;
 SELECT count(*)::integer INTO v FROM anna_barber.loyalty_visits WHERE organization_id=p_org AND unit_id=p_unit AND card_id=c.id;
 RETURN jsonb_build_object('unit',u.display_name,'visits',v,'goal',c.goal,'benefit',c.benefit,'expiresAt',c.expires_at);
END $$;
REVOKE ALL ON FUNCTION anna_barber.loyalty_card(uuid,uuid,text,uuid,uuid,uuid,text,integer,text) FROM PUBLIC;
