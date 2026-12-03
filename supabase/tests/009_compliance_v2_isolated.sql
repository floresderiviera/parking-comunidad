begin;
select plan(16);
-- Isolated pgTAP: synthetic records, transaction rolled back.
insert into auth.users (
 id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,
 raw_app_meta_data,raw_user_meta_data,created_at,updated_at,
 confirmation_token,email_change,email_change_token_new,recovery_token
) values (
 '81000000-0000-4000-8000-000000000001',
 '00000000-0000-0000-0000-000000000000',
 'authenticated','authenticated','v2-owner@example.invalid','',now(),'{}','{}',
 now(),now(),'','','',''
);
insert into public.communities(id,slug,name)
values ('82000000-0000-4000-8000-000000000001','compliance-v2-qa','Compliance V2 QA');
insert into public.community_members(community_id,user_id,roles,state)
values ('82000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001',array['ADMIN'],'Activo');
insert into public.dwellings(id,community_id,display_name,responsible_user_id)
values('83000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','V2 QA home',
 '81000000-0000-4000-8000-000000000001');

select ok(to_regclass('public.compliance_v2_activation') is not null,'Activation table exists');
select ok(to_regclass('public.compliance_v2_rule_versions') is not null,'Versioned V2 policy table exists');
select ok(not has_table_privilege('authenticated','public.compliance_v2_activation','UPDATE'),
 'An authenticated user cannot activate V2');
select ok(not has_table_privilege('authenticated','public.compliance_v2_rule_versions','INSERT'),
 'Policy drafts cannot be inserted outside audited RPC');
select has_trigger('public','incidents','zz_incidents_capture_compliance_v2',
 'V2 close trigger installed but disabled by default');
select set_config('request.jwt.claim.sub',
 '81000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims',jsonb_build_object(
 'sub','81000000-0000-4000-8000-000000000001',
 'role','authenticated','iat',extract(epoch from now())::bigint
)::text,true);
set local role authenticated;
select is((public.parking_get_compliance_v2_mode(
 '82000000-0000-4000-8000-000000000001')->>'enabled')::boolean,false,
 'New community defaults to V1; no activation');
reset role;
select is(private.compliance_v2_confirmed_points('Alta',false,private.default_compliance_rules_v2()),
 12,'Confirmed high is 12 points');
select is(private.compliance_v2_confirmed_points('Alta',true,private.default_compliance_rules_v2()),
 16,'Repeat high is 16 points');
select is((private.validate_compliance_rules_v2('{}'::jsonb)->'open'->>'Alta')::integer,
 6,'V2 draft defaults include provisional high 6');

insert into public.incidents(id,community_id,dwelling_id,type,description,priority,attempts)
values ('84000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001',
 '83000000-0000-4000-8000-000000000001','QR no presentado','Synthetic v1 case','Normal',1);
update public.incidents set state='Cerrada',closed_at=now(),close_action='Aviso al propietario'
where id='84000000-0000-4000-8000-000000000001';
select is((select compliance_deduction::integer from public.incidents
 where id='84000000-0000-4000-8000-000000000001'),6,
 'Default closure still freezes V1 points');
select is((select compliance_v2_rule_version_id from public.incidents
 where id='84000000-0000-4000-8000-000000000001'),null::uuid,
 'V1 snapshot has no V2 version marker');

insert into public.compliance_v2_rule_versions(
 id,community_id,version,rules,reason,created_by
) values (
 '85000000-0000-4000-8000-000000000001',
 '82000000-0000-4000-8000-000000000001',1,
 private.default_compliance_rules_v2(),'Approved for QA only',
 '81000000-0000-4000-8000-000000000001'
);
insert into public.compliance_v2_activation(
 community_id,enabled,rule_version_id,activated_at,activated_by
) values (
 '82000000-0000-4000-8000-000000000001',true,
 '85000000-0000-4000-8000-000000000001',now(),
 '81000000-0000-4000-8000-000000000001'
);
set local role authenticated;
select is((public.parking_get_compliance_v2_mode(
 '82000000-0000-4000-8000-000000000001')->>'enabled')::boolean,true,
 'V2 is active only when explicitly configured');
reset role;

insert into public.incidents(id,community_id,dwelling_id,type,description,priority,attempts)
values ('84000000-0000-4000-8000-000000000002','82000000-0000-4000-8000-000000000001',
 '83000000-0000-4000-8000-000000000001','Acceso no autorizado','Synthetic v2 case','Alta',5);
update public.incidents set state='Cerrada',closed_at=now(),close_action='Aviso al propietario'
where id='84000000-0000-4000-8000-000000000002';
select is((select compliance_deduction::integer from public.incidents
 where id='84000000-0000-4000-8000-000000000002'),12,
 'V2 closing replaces V1 provisional with 12, no administrative followup penalty');
select is((select compliance_v2_rule_version_id from public.incidents
 where id='84000000-0000-4000-8000-000000000002'),
 '85000000-0000-4000-8000-000000000001'::uuid,'V2 snapshot retains policy version');
select is((select compliance_deduction::integer from public.incidents
 where id='84000000-0000-4000-8000-000000000001'),6,
 'V1 historic snapshot remains exactly six after V2 activation');

update public.incidents set close_comment='Change after closing'
where id='84000000-0000-4000-8000-000000000002';
select is((select compliance_deduction::integer from public.incidents
 where id='84000000-0000-4000-8000-000000000002'),12,
 'Updating a closed case does not rescore V2');

select * from finish();
rollback;
