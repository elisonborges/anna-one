-- Run only on isolated test branch. The inner subtransaction rolls back every synthetic row.
DO $test$
DECLARE
 t uuid; actor uuid:=gen_random_uuid(); institution uuid:=gen_random_uuid(); seller uuid:=gen_random_uuid(); customer uuid:=gen_random_uuid();
 md uuid; cat uuid:=gen_random_uuid(); item uuid:=gen_random_uuid(); ic bigint; pl uuid:=gen_random_uuid(); pe uuid:=gen_random_uuid();
 offer uuid:=gen_random_uuid(); promo uuid:=gen_random_uuid(); prop uuid:=gen_random_uuid(); ln uuid:=gen_random_uuid(); ord uuid:=gen_random_uuid(); ct uuid:=gen_random_uuid();
 rid uuid; aid uuid; ch uuid:=gen_random_uuid(); sc uuid:=gen_random_uuid(); second uuid; op uuid:=gen_random_uuid(); decision uuid; ref text; day date:=(now() AT TIME ZONE 'America/Fortaleza')::date; tag text:=replace(gen_random_uuid()::text,'-',''); n int; parent uuid:=gen_random_uuid();
BEGIN
 BEGIN
 SELECT id INTO STRICT t FROM business.tenants WHERE kind='internal' AND status='active';
 SELECT id INTO md FROM public.modules WHERE code='anna-display';
 IF md IS NULL THEN INSERT INTO public.modules(code,name,status) VALUES('anna-display','Display fixture','available') RETURNING id INTO md; ELSE UPDATE public.modules SET status='available' WHERE id=md; END IF;
 INSERT INTO public.app_users(id,email,display_name) VALUES(actor,'fixture-'||tag||'@example.invalid','Fixture commercial');
 INSERT INTO public.platform_admins(user_id) VALUES(actor);
 INSERT INTO business.tenant_memberships(tenant_id,user_id,role,active) VALUES(t,actor,'owner',true);
 PERFORM set_config('anna.tenant_id',t::text,true);PERFORM set_config('anna.actor_id',actor::text,true);
 INSERT INTO public.institutions(id,name,slug,status) VALUES(institution,'Fixture institutional','fixture-'||tag,'active');
 INSERT INTO core.parties(id,tenant_id,kind,legal_name,country_code,created_by) VALUES(seller,t,'PJ','Fixture seller','BR',actor),(customer,t,'PJ','Fixture customer','BR',actor);
 INSERT INTO business.companies(tenant_id,party_id) VALUES(t,seller);
 INSERT INTO core.institution_links(tenant_id,institution_id,party_id,valid_from,created_by) VALUES(t,institution,customer,day-1,actor);
 INSERT INTO business.catalog_categories(id,tenant_id,name,created_by) VALUES(cat,t,'Fixture '||tag,actor);
 INSERT INTO business.catalog_items(id,tenant_id,category_id,kind,name,unit,created_by) VALUES(item,t,cat,'license','Fixture Display','device',actor) RETURNING code INTO ic;
 INSERT INTO business.price_lists(id,tenant_id,seller_id,name,created_by) VALUES(pl,t,seller,'Fixture '||tag,actor);
 INSERT INTO business.price_entries(id,tenant_id,list_id,item_id,unit,unit_price,valid_from,created_by) VALUES(pe,t,pl,item,'device',100,day-1,actor);
 INSERT INTO business.commercial_offers(id,tenant_id,seller_id,list_id,code,name,kind,scope_unit,min_quantity,max_quantity,valid_from,valid_until,discount_bp,operation_id,created_by) VALUES(offer,t,seller,pl,'FIX-'||upper(left(tag,20)),'Fixture','plan','screen',1,2,day-1,day+30,0,gen_random_uuid(),actor);
 INSERT INTO business.commercial_offer_items(tenant_id,offer_id,item_id,list_id,price_from,quantity,module_id,module_code) VALUES(t,offer,item,pl,day-1,1,md,'anna-display');
 INSERT INTO business.commercial_offer_promotions(id,tenant_id,offer_id,code,kind,discount_bp,valid_from,valid_until,reason,operation_id,created_by) VALUES(promo,t,offer,'FIX','courtesy',10000,day-1,day+30,'Fixture',gen_random_uuid(),actor);
 INSERT INTO business.proposals(id,tenant_id,customer_id,seller_id,list_id,title,customer_name,seller_name,list_name,valid_until,status,created_by) VALUES(prop,t,customer,seller,pl,'Fixture','Fixture customer','Fixture seller','Fixture list',day+30,'converted',actor);
 INSERT INTO business.proposal_lines(id,tenant_id,proposal_id,price_entry_id,item_id,item_code,item_name,unit,quantity,unit_price,discount_pct) VALUES(ln,t,prop,pe,item,ic,'Fixture Display','device',1,100,100);
 INSERT INTO business.offer_proposal_links(tenant_id,proposal_id,offer_id,customer_id,promotion_id,quantity,discount_bp,offer_snapshot,operation_id,created_by) VALUES(t,prop,offer,customer,promo,1,10000,jsonb_build_object('scope_unit','screen','items',jsonb_build_array(jsonb_build_object('item_id',item,'module_id',md,'module_code','anna-display','quantity',1))),gen_random_uuid(),actor);
 INSERT INTO business.commercial_orders(id,tenant_id,proposal_id,total,status,created_by) VALUES(ord,t,prop,0,'contract_formalized',actor);
 INSERT INTO business.contracts(id,tenant_id,order_id,customer_id,seller_id,payer_id,title,contract_kind,customer_name,seller_name,payer_name,total,valid_from,valid_until,status,created_by,signed_on,signature_ref,activated_at) VALUES(ct,t,ord,customer,seller,customer,'Fixture','license','Fixture customer','Fixture seller','Fixture customer',0,day-1,day+30,'active',actor,day-1,'fixture',now());
 SELECT x.right_id,x.allocation_id INTO rid,aid FROM business.register_commercial_display_screen(ct,ln,institution,ch,sc,1,md,'anna-display',ARRAY[institution],op) x;
 IF rid IS NULL OR aid IS NULL THEN RAISE EXCEPTION 'fixture registration failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM business.register_commercial_display_screen(ct,ln,institution,ch,sc,1,md,'anna-display',ARRAY[institution],op) x WHERE x.reused AND x.allocation_id=aid) THEN RAISE EXCEPTION 'idempotent registration failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM business.master_commercial_candidates c WHERE c.allocation_id=aid AND c.scope_kind='screen' AND c.channel_id=ch AND c.screen_id=sc) THEN RAISE EXCEPTION 'candidate missing'; END IF;
 IF EXISTS(SELECT 1 FROM business.master_effective_institution_modules e WHERE e.institution_id=institution AND e.module_id=md AND e.enabled) THEN RAISE EXCEPTION 'unapproved grant'; END IF;
 op:=gen_random_uuid(); SELECT x.decision_id INTO decision FROM business.master_decide_commercial(actor,aid,institution,'approve','fixture',op) x;
 IF decision IS NULL OR NOT EXISTS(SELECT 1 FROM business.master_decide_commercial(actor,aid,institution,'approve','fixture',op) x WHERE x.reused AND x.decision_id=decision) THEN RAISE EXCEPTION 'approve retry failed'; END IF;
 IF NOT business.master_display_screen_allowed(institution,ch,sc) OR business.master_display_screen_allowed(institution,ch,gen_random_uuid()) OR business.master_display_screen_allowed(institution,gen_random_uuid(),sc) OR business.master_display_screen_allowed(gen_random_uuid(),ch,sc) THEN RAISE EXCEPTION 'exact screen scope failed'; END IF;
 -- Missing payment proof must invalidate even an approved commercial source.
 UPDATE business.commercial_orders SET total=100 WHERE id=ord;
 IF EXISTS(SELECT 1 FROM business.master_commercial_active WHERE allocation_id=aid) THEN RAISE EXCEPTION 'unconfirmed payment active'; END IF;
 UPDATE business.commercial_orders SET total=0 WHERE id=ord;
 -- Expiry at the explicit contract boundary.
 UPDATE business.contracts SET valid_from=day-10,valid_until=day-1 WHERE id=ct;
 IF EXISTS(SELECT 1 FROM business.master_commercial_active WHERE allocation_id=aid) THEN RAISE EXCEPTION 'expired contract active'; END IF;
 UPDATE business.contracts SET valid_from=day-1,valid_until=day+30 WHERE id=ct;
 UPDATE business.contracts SET status='suspended' WHERE id=ct;
 IF business.master_display_screen_allowed(institution,ch,sc) THEN RAISE EXCEPTION 'suspension failed'; END IF;
 UPDATE business.contracts SET status='active' WHERE id=ct;
 IF NOT business.master_display_screen_allowed(institution,ch,sc) THEN RAISE EXCEPTION 'resume failed'; END IF;
 INSERT INTO public.institution_modules(institution_id,module_id,enabled) VALUES(institution,md,true);
 PERFORM * FROM business.master_decide_commercial(actor,aid,institution,'revoke','fixture',gen_random_uuid());
 IF EXISTS(SELECT 1 FROM business.master_commercial_active WHERE allocation_id=aid) OR NOT business.master_display_screen_allowed(institution,ch,sc) OR NOT EXISTS(SELECT 1 FROM business.master_effective_institution_modules e WHERE e.institution_id=institution AND e.module_id=md AND e.enabled AND e.manual_enabled AND NOT e.commercial_enabled) THEN RAISE EXCEPTION 'selective revocation failed'; END IF;
 RAISE EXCEPTION USING ERRCODE='PZ119',MESSAGE='fixture passed; rollback all synthetic rows';
 EXCEPTION WHEN SQLSTATE 'PZ119' THEN NULL;
 END;
END $test$;