-- Isolated pgTAP verification of OWNER role filtering and ADMIN priority.
-- Never run this test in the shared PRE/PRO Supabase database.
begin;
select plan(19);

insert into auth.users (
  id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at,
  confirmation_token,email_change,email_change_token_new,recovery_token
) values
 ('81000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','dual-admin@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','',''),
 ('81000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','admin-only@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','',''),
 ('81000000-0000-4000-8000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','control-no-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','',''),
 ('81000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','owner-only@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','',''),
 ('81000000-0000-4000-8000-000000000005','00000000-0000-0000-0000-000000000000','authenticated','authenticated','foreign-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','');

insert into public.communities(id,slug,name) values
 ('82000000-0000-4000-8000-000000000001','recipient-roles-a','Recipient Roles A'),
 ('82000000-0000-4000-8000-000000000002','recipient-roles-b','Recipient Roles B');

insert into public.community_members(community_id,user_id,roles,state) values
 ('82000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001',array['ADMIN','PROPIETARIO'],'Activo'),
 ('82000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000002',array['ADMIN'],'Activo'),
 ('82000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000003',array['CONTROL'],'Activo'),
 ('82000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000004',array['PROPIETARIO'],'Activo'),
 ('82000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000005',array['PROPIETARIO'],'Activo');

insert into public.dwellings(id,community_id,display_name,responsible_user_id) values
 ('83000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','Dual','81000000-0000-4000-8000-000000000001'),
 ('83000000-0000-4000-8000-000000000002','82000000-0000-4000-8000-000000000001','Revoked','81000000-0000-4000-8000-000000000003'),
 ('83000000-0000-4000-8000-000000000003','82000000-0000-4000-8000-000000000001','Owner only','81000000-0000-4000-8000-000000000004');

insert into public.incidents(id,community_id,dwelling_id,type,description) values
 ('84000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000001','Otro','Dual role'),
 ('84000000-0000-4000-8000-000000000002','82000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000002','Otro','Control no owner'),
 ('84000000-0000-4000-8000-000000000003','82000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000003','Otro','Owner only');

select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='84000000-0000-4000-8000-000000000001' and event_type='incident.created'),2,'dual role: created incident generates two ADMIN rows');

update public.incidents set state='Cerrada',closed_at=now(),close_action='Sin actuación'
where id in ('84000000-0000-4000-8000-000000000001','84000000-0000-4000-8000-000000000002','84000000-0000-4000-8000-000000000003');

select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='84000000-0000-4000-8000-000000000001' and event_type='incident.closed'),2,
 'dual role incident.closed: only 2 ADMIN, no duplicate OWNER');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='84000000-0000-4000-8000-000000000001' and event_type='incident.closed'
 and recipient_user_id='81000000-0000-4000-8000-000000000001' and recipient_kind='ADMIN'),1,
 'dual-role identity receives ADMIN audience');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='84000000-0000-4000-8000-000000000001' and event_type='incident.closed'
 and recipient_kind='OWNER'),0,'dual role incident.closed: OWNER suppressed');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='84000000-0000-4000-8000-000000000002' and event_type='incident.closed'
 and recipient_kind='OWNER'),0,'CONTROL-only recipient never queued as OWNER');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='84000000-0000-4000-8000-000000000003' and event_type='incident.closed'
 and recipient_kind='OWNER' and recipient_user_id='81000000-0000-4000-8000-000000000004'),1,
 'PROPIETARIO receives OWNER');

insert into public.requests(id,community_id,dwelling_id,type,reason) values
 ('85000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000001','RENOVACION_QR','Dual request'),
 ('85000000-0000-4000-8000-000000000002','82000000-0000-4000-8000-000000000001','83000000-0000-4000-8000-000000000002','RENOVACION_QR','Control request');

select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='85000000-0000-4000-8000-000000000001' and event_type='request.created'),2,
 'dual role request.created notifies two ADMIN only');

update public.requests set state='Aprobada',resolved_at=now()
where id in ('85000000-0000-4000-8000-000000000001','85000000-0000-4000-8000-000000000002');

select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='85000000-0000-4000-8000-000000000001' and event_type='request.resolved'),2,
 'dual role request.resolved: two ADMIN');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='85000000-0000-4000-8000-000000000001' and event_type='request.resolved'
 and recipient_user_id='81000000-0000-4000-8000-000000000001' and recipient_kind='ADMIN'),1,
 'dual-role identity receives ADMIN for resolved request');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='85000000-0000-4000-8000-000000000001' and event_type='request.resolved'
 and recipient_kind='OWNER'),0,'dual role request.resolved: OWNER suppressed');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='85000000-0000-4000-8000-000000000002' and event_type='request.resolved'
 and recipient_kind='OWNER'),0,'CONTROL-only request resolved does not queue OWNER');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='85000000-0000-4000-8000-000000000002' and event_type='request.resolved'
 and recipient_kind='ADMIN'),2,'CONTROL-only request still notifies ADMIN');

-- Repeated queue calls are idempotent and do not change the selected audience.
select private.parking_queue_notification(
 '82000000-0000-4000-8000-000000000001'::uuid,'incident.closed',
 '84000000-0000-4000-8000-000000000001'::uuid,'81000000-0000-4000-8000-000000000001'::uuid
);
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='84000000-0000-4000-8000-000000000001' and event_type='incident.closed'),2,
 'requeue does not duplicate dual-role incident event');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='84000000-0000-4000-8000-000000000001' and event_type='incident.closed'
 and recipient_kind='OWNER'),0,'requeue preserves ADMIN audience priority');

-- Membership downgraded before generating an OWNER notice: do not queue it.
update public.community_members set roles=array['CONTROL']
 where community_id='82000000-0000-4000-8000-000000000001'
   and user_id='81000000-0000-4000-8000-000000000004';
select private.parking_queue_notification(
 '82000000-0000-4000-8000-000000000001'::uuid,'request.resolved',
 '85000000-0000-4000-8000-000000000003'::uuid,'81000000-0000-4000-8000-000000000004'::uuid
);
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='85000000-0000-4000-8000-000000000003' and event_type='request.resolved'
 and recipient_kind='OWNER'),0,'revoked PROPIETARIO role excludes OWNER at queue time');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='85000000-0000-4000-8000-000000000003' and event_type='request.resolved'
 and recipient_kind='ADMIN'),2,'role revocation does not exclude ADMIN notices');

select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='84000000-0000-4000-8000-000000000001' and event_type='incident.closed'
 and recipient_user_id='81000000-0000-4000-8000-000000000005'),0,'foreign-community user excluded');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='84000000-0000-4000-8000-000000000001' and event_type='incident.closed'
 and (sent_at is not null or attempts<>0)),0,'all queued notices remain unsent');
select ok(not has_table_privilege('authenticated','public.parking_notification_outbox','SELECT'),
 'authenticated cannot read notification queue');

select * from finish();
rollback;
