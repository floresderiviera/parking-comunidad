-- ROOT incident maintenance: isolated local pgTAP only.
begin;
select plan(22);

select has_column('public','incidents','merged_into_incident_id','merge target column exists');
select has_column('public','incidents','merged_followup_id','synthetic follow-up provenance exists');
select has_function('public','parking_root_incident_maintenance',
  array['uuid','uuid','uuid','jsonb','text','boolean','text'],
  'ROOT incident maintenance RPC exists');

insert into auth.users (
  id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at,
  confirmation_token,email_change,email_change_token_new,recovery_token
) values
 ('d1000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000',
  'authenticated','authenticated','root-maint@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now(),'','','',''),
 ('d1000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000',
  'authenticated','authenticated','admin-maint@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','');

insert into public.communities(id,slug,name)
values ('d2000000-0000-4000-8000-000000000001','root-maint-test','ROOT Maintenance Test');

-- ROOT is provisioned only from a backend-safe service-role context and deliberately
-- has no community_members row. Reproduce that invariant in the isolated fixture.
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
update public.profiles set name='ROOT Test',state='Activo',is_root=true
 where user_id='d1000000-0000-4000-8000-000000000001';
select set_config('request.jwt.claim.role','',true);
select set_config('request.jwt.claims','{}',true);

update public.profiles set name='ADMIN Test',state='Activo',is_root=false
 where user_id='d1000000-0000-4000-8000-000000000002';

insert into public.community_members(community_id,user_id,roles,state) values
 ('d2000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000002',array['ADMIN'],'Activo');

insert into public.incidents(
 id,community_id,occurred_at,created_by,observed_plate,infraction_plate,type,description,
 photo_url,state,event_id,attempts,priority
) values
 ('d3000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001',
  now()-interval '2 hours','d1000000-0000-4000-8000-000000000002',
  'NH269WD','NH269WD','Matrícula no registrada','Matrícula escrita con error',
  'storage:d2000000-0000-4000-8000-000000000001/d3000000-0000-4000-8000-000000000001/primary.jpg',
  'Abierta','ROOT-EVENT-PRIMARY',1,'Normal'),
 ('d3000000-0000-4000-8000-000000000002','d2000000-0000-4000-8000-000000000001',
  now()-interval '1 hour','d1000000-0000-4000-8000-000000000002',
  'HM269WD','HM269WD','Matrícula no registrada','Segundo registro del mismo caso',
  'storage:d2000000-0000-4000-8000-000000000001/d3000000-0000-4000-8000-000000000002/secondary.jpg',
  'Abierta','ROOT-EVENT-SECONDARY',1,'Normal');

insert into public.file_objects(
 id,community_id,incident_id,bucket_id,object_path,original_name,mime_type,created_by
) values (
 'd4000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001',
 'd3000000-0000-4000-8000-000000000002','parking-private',
 'd2000000-0000-4000-8000-000000000001/d3000000-0000-4000-8000-000000000002/secondary.jpg',
 'secondary.jpg','image/jpeg','d1000000-0000-4000-8000-000000000002'
);

delete from public.parking_notification_dispatch
 where entity_id in ('d3000000-0000-4000-8000-000000000001','d3000000-0000-4000-8000-000000000002');
insert into public.parking_notification_dispatch(
 id,community_id,event_type,entity_id,event_at,type_label,state,event_snapshot
) values
 ('d5000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001',
  'incident.created','d3000000-0000-4000-8000-000000000002',now()-interval '1 hour',
  'Matrícula no registrada','pending','{"observed_plate":"HM269WD","sealed":"opening"}'::jsonb),
 ('d5000000-0000-4000-8000-000000000002','d2000000-0000-4000-8000-000000000001',
  'incident.closed','d3000000-0000-4000-8000-000000000002',now()-interval '30 minutes',
  'Matrícula no registrada','sent','{"observed_plate":"HM269WD","sealed":"closing"}'::jsonb);

delete from public.parking_notification_outbox
 where entity_id in ('d3000000-0000-4000-8000-000000000001','d3000000-0000-4000-8000-000000000002');
insert into public.parking_notification_outbox(
 id,community_id,event_type,entity_id,recipient_email,recipient_kind,state
) values
 ('d6000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001',
  'incident.created','d3000000-0000-4000-8000-000000000002','held@example.invalid','ADMIN','pending'),
 ('d6000000-0000-4000-8000-000000000002','d2000000-0000-4000-8000-000000000001',
  'incident.closed','d3000000-0000-4000-8000-000000000002','sent@example.invalid','ADMIN','sent');

insert into public.incidents(
 id,community_id,occurred_at,created_by,observed_plate,infraction_plate,type,description,
 photo_url,state,event_id,attempts,priority
) values
 ('d3000000-0000-4000-8000-000000000003','d2000000-0000-4000-8000-000000000001',
  '2026-12-01 08:00:00+00','d1000000-0000-4000-8000-000000000002',
  'COLLIDE1','COLLIDE1','Matrícula no registrada','Caso principal para colisión diaria',
  'storage:collision-primary.jpg','Abierta','ROOT-COLLISION-PRIMARY',2,'Normal'),
 ('d3000000-0000-4000-8000-000000000004','d2000000-0000-4000-8000-000000000001',
  '2026-12-02 09:00:00+00','d1000000-0000-4000-8000-000000000002',
  'COLLIDE1','COLLIDE1','Matrícula no registrada','Caso secundario para colisión diaria',
  'storage:collision-secondary.jpg','Abierta','ROOT-COLLISION-SECONDARY',1,'Normal');

insert into public.incident_followups(
 community_id,incident_id,occurred_at,created_by,attempt_number,observed_plate,observation
) values (
 'd2000000-0000-4000-8000-000000000001',
 'd3000000-0000-4000-8000-000000000003',
 '2026-12-02 08:30:00+00',
 'd1000000-0000-4000-8000-000000000002',
 2,'COLLIDE1','Seguimiento existente el mismo día que la secundaria'
);

set local role authenticated;
select set_config('request.jwt.claims',
 '{"sub":"d1000000-0000-4000-8000-000000000002","role":"authenticated"}',true);

select throws_ok(
  $$select public.parking_root_incident_maintenance(
    'd2000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000002',
    '{"observed_plate":"HM269WD","infraction_plate":"HM269WD"}'::jsonb,
    'Corregir matrícula y unificar caso duplicado',false,null)$$,
  'ROOT required','ADMIN cannot preview ROOT maintenance'
);

select set_config('request.jwt.claims',
 '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated","iat":2000000000}',true);

select throws_ok(
  $select public.parking_root_incident_maintenance(
    'd2000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000003',
    'd3000000-0000-4000-8000-000000000004',
    '{}'::jsonb,
    'Validar colisión diaria antes de unificar',false,null)$,
  'La unificación produciría más de un seguimiento el mismo día (02/12/2026). Revisión manual requerida.',
  'same-day follow-up collision fails closed before merge'
);

select is(
 (public.parking_root_incident_maintenance(
    'd2000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000002',
    '{"observed_plate":"HM269WD","infraction_plate":"HM269WD"}'::jsonb,
    'Corregir matrícula y unificar caso duplicado',false,null)->>'readOnly')::boolean,
 true,'ROOT preview is read-only'
);
select is(
 (select observed_plate from public.incidents where id='d3000000-0000-4000-8000-000000000001'),
 'NH269WD','preview does not mutate primary'
);

select ok(
 (public.parking_root_incident_maintenance(
    'd2000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000002',
    '{"observed_plate":"HM269WD","infraction_plate":"HM269WD"}'::jsonb,
    'Corregir matrícula y unificar caso duplicado',false,null)->>'fingerprint') ~ '^[0-9a-f]{32}$',
 'preview returns consistency fingerprint'
);

with preview as (
 select public.parking_root_incident_maintenance(
    'd2000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000002',
    '{"observed_plate":"HM269WD","infraction_plate":"HM269WD"}'::jsonb,
    'Corregir matrícula y unificar caso duplicado',false,null) as plan
)
select ok(
 (select (public.parking_root_incident_maintenance(
    'd2000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000001',
    'd3000000-0000-4000-8000-000000000002',
    '{"observed_plate":"HM269WD","infraction_plate":"HM269WD"}'::jsonb,
    'Corregir matrícula y unificar caso duplicado',true,plan->>'fingerprint')->>'applied')::boolean
  from preview),
 'ROOT apply succeeds only with reviewed fingerprint'
);

reset role;

select is((select observed_plate from public.incidents where id='d3000000-0000-4000-8000-000000000001'),
 'HM269WD','primary observed plate corrected');
select is((select infraction_plate from public.incidents where id='d3000000-0000-4000-8000-000000000001'),
 'HM269WD','primary infraction plate corrected');
select is((select merged_into_incident_id from public.incidents where id='d3000000-0000-4000-8000-000000000002'),
 'd3000000-0000-4000-8000-000000000001'::uuid,'secondary retained and marked absorbed');
select is((select attempts from public.incidents where id='d3000000-0000-4000-8000-000000000001'),
 2,'two original occurrences become two attempts');
select is((select count(*)::int from public.incident_followups
 where incident_id='d3000000-0000-4000-8000-000000000001'),1,
 'secondary occurrence preserved as one follow-up');
select is((select occurred_at from public.incident_followups
 where id=(select merged_followup_id from public.incidents
   where id='d3000000-0000-4000-8000-000000000002')),
 (select occurred_at from public.incidents where id='d3000000-0000-4000-8000-000000000002'),
 'absorbed occurrence keeps original timestamp');
select is((select followup_id from public.file_objects
 where id='d4000000-0000-4000-8000-000000000001'),
 (select merged_followup_id from public.incidents
   where id='d3000000-0000-4000-8000-000000000002'),
 'secondary evidence metadata reparented to synthetic follow-up');
select is((select state from public.parking_notification_dispatch
 where id='d5000000-0000-4000-8000-000000000001'),'obsolete',
 'unsent grouped notification becomes obsolete');
select is((select state from public.parking_notification_dispatch
 where id='d5000000-0000-4000-8000-000000000002'),'sent',
 'sent grouped notification is preserved');
select is((select event_snapshot->>'sealed' from public.parking_notification_dispatch
 where id='d5000000-0000-4000-8000-000000000002'),'closing',
 'sent immutable snapshot is preserved');
select is((select state from public.parking_notification_outbox
 where id='d6000000-0000-4000-8000-000000000001'),'obsolete',
 'unsent legacy outbox becomes obsolete');
select is((select state from public.parking_notification_outbox
 where id='d6000000-0000-4000-8000-000000000002'),'sent',
 'sent legacy outbox is preserved');
select is((select count(*)::int from public.audit_log
 where action in ('ROOT_INCIDENT_CORRECTION','ROOT_INCIDENT_MERGE','ROOT_INCIDENT_ABSORBED')
   and entity_id in (
    'd3000000-0000-4000-8000-000000000001'::uuid,
    'd3000000-0000-4000-8000-000000000002'::uuid
   )),3,'correction and merge are fully audited');

select * from finish();
rollback;
