-- Isolated pgtap acceptance: four notification events, recipients, privacy and deduplication.
-- Test fixtures exist only in the local database transaction; never run on shared Supabase.
begin;
select plan(24);

insert into auth.users (
  id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at,
  confirmation_token,email_change,email_change_token_new,recovery_token
) values
 ('71000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','accept-owner-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','',''),
 ('71000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','accept-owner-b@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','',''),
 ('71000000-0000-4000-8000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','accept-admin-1@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','',''),
 ('71000000-0000-4000-8000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','accept-admin-2@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','',''),
 ('71000000-0000-4000-8000-000000000005','00000000-0000-0000-0000-000000000000','authenticated','authenticated','accept-inactive@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','',''),
 ('71000000-0000-4000-8000-000000000006','00000000-0000-0000-0000-000000000000','authenticated','authenticated','accept-foreign-admin@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','');

insert into public.communities (id,slug,name) values
 ('72000000-0000-4000-8000-000000000001','accept-notif-a','Acceptance Notif A'),
 ('72000000-0000-4000-8000-000000000002','accept-notif-b','Acceptance Notif B');

insert into public.community_members (community_id,user_id,roles,state) values
 ('72000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000001',array['PROPIETARIO'],'Activo'),
 ('72000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000002',array['PROPIETARIO'],'Activo'),
 ('72000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000003',array['ADMIN'],'Activo'),
 ('72000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000004',array['ADMIN'],'Activo'),
 ('72000000-0000-4000-8000-000000000001','71000000-0000-4000-8000-000000000005',array['ADMIN'],'Inactivo'),
 ('72000000-0000-4000-8000-000000000002','71000000-0000-4000-8000-000000000006',array['ADMIN'],'Activo');

insert into public.dwellings(id,community_id,display_name,responsible_user_id) values
 ('73000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000001','Accept Dwelling','71000000-0000-4000-8000-000000000001');

insert into public.incidents(id,community_id,dwelling_id,type,description)
values ('74000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000001','Otro','Acceptance incident');

select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and event_type='incident.created'),2,'incident.created: two active ADMIN recipients');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and event_type='incident.created' and recipient_kind='OWNER'),0,'incident.created: no OWNER message');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and recipient_user_id='71000000-0000-4000-8000-000000000005'),0,'inactive ADMIN not queued');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and recipient_user_id='71000000-0000-4000-8000-000000000006'),0,'foreign community ADMIN excluded');
select is((select count(distinct recipient_email)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and event_type='incident.created'),2,'incident.created: distinct addresses');

update public.dwellings set responsible_user_id='71000000-0000-4000-8000-000000000002'
where id='73000000-0000-4000-8000-000000000001';
update public.incidents set state='Cerrada',closed_at=now(),close_action='Sin actuación'
where id='74000000-0000-4000-8000-000000000001';

select is((select responsible_at_event_user_id from public.incidents
 where id='74000000-0000-4000-8000-000000000001'),
 '71000000-0000-4000-8000-000000000001'::uuid,'incident original responsible remains frozen');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and event_type='incident.closed'),3,'incident.closed: two ADMIN plus frozen OWNER');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and event_type='incident.closed' and recipient_kind='OWNER'
 and recipient_user_id='71000000-0000-4000-8000-000000000001'),1,'incident.closed: frozen owner receives notice');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and event_type='incident.closed'
 and recipient_user_id='71000000-0000-4000-8000-000000000002'),0,'incident.closed: newly reassigned owner excluded');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and event_type='incident.closed' and recipient_kind='ADMIN'),2,'incident.closed: ADMIN recipients distinct');

-- Simulates only Storage path association by application upload; no Storage object is written.
update public.parking_notification_outbox
set attachment_path='72000000-0000-4000-8000-000000000001/incidents/74000000-0000-4000-8000-000000000001/informe-oficial.pdf'
where entity_id='74000000-0000-4000-8000-000000000001' and event_type='incident.closed';
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and event_type='incident.closed' and attachment_path is not null),3,
 'incident.closed: all three rows can reference the private official PDF path');
select ok((select not public from storage.buckets where id='parking-private-reports'),'notification attachments use private bucket');

update public.incidents set description='Updated after closure'
where id='74000000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='74000000-0000-4000-8000-000000000001' and event_type='incident.closed'),3,'no duplicate incident.closed after unrelated edit');

insert into public.requests (id,community_id,dwelling_id,type,reason)
values ('75000000-0000-4000-8000-000000000001','72000000-0000-4000-8000-000000000001','73000000-0000-4000-8000-000000000001','RENOVACION_QR','Acceptance request');

select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='75000000-0000-4000-8000-000000000001' and event_type='request.created'),2,'request.created: two ADMIN');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='75000000-0000-4000-8000-000000000001' and event_type='request.created' and recipient_kind='OWNER'),0,'request.created: no OWNER');
select is((select responsible_at_request_user_id from public.requests
 where id='75000000-0000-4000-8000-000000000001'),'71000000-0000-4000-8000-000000000002'::uuid,
 'request responsible frozen on creation');

update public.dwellings set responsible_user_id='71000000-0000-4000-8000-000000000001'
where id='73000000-0000-4000-8000-000000000001';
update public.requests set state='Aprobada',resolved_at=now()
where id='75000000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='75000000-0000-4000-8000-000000000001' and event_type='request.resolved'),3,'request.resolved: two ADMIN plus frozen OWNER');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='75000000-0000-4000-8000-000000000001' and event_type='request.resolved' and recipient_kind='OWNER'
 and recipient_user_id='71000000-0000-4000-8000-000000000002'),1,'request.resolved: original requester responsible receives');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='75000000-0000-4000-8000-000000000001' and event_type='request.resolved'
 and recipient_user_id='71000000-0000-4000-8000-000000000001'),0,'request.resolved: newly assigned owner excluded');
update public.requests set reason='Later adjustment'
where id='75000000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id='75000000-0000-4000-8000-000000000001' and event_type='request.resolved'),3,'no duplicate request.resolved after unrelated edit');

-- The private queue is not accessible to browser-role accounts.
select ok(not has_table_privilege('authenticated','public.parking_notification_outbox','SELECT'),'authenticated cannot read queue');
select ok(not has_table_privilege('anon','public.parking_notification_outbox','SELECT'),'anonymous cannot read queue');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id in ('74000000-0000-4000-8000-000000000001'::uuid,'75000000-0000-4000-8000-000000000001'::uuid)
 and (attempts<>0 or sent_at is not null)),0,'all test notifications remain unsent');
select is((select count(*)::int from public.parking_notification_outbox
 where entity_id in ('74000000-0000-4000-8000-000000000001'::uuid,'75000000-0000-4000-8000-000000000001'::uuid)
 and state<>'pending'),0,'all test notifications remain pending');

select * from finish();
rollback;
