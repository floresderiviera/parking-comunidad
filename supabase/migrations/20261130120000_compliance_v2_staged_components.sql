-- STAGED BACKEND COMPONENTS. NO ACTIVATION, NO TRIGGER REPLACEMENT.
-- PRE and PRO share Supabase: do not run remotely without a separately approved release.
-- Requires 20261130110000_compliance_v2_draft_only.sql.

create table if not exists public.compliance_v2_activation (
  community_id uuid primary key references public.communities(id) on delete cascade,
  enabled boolean not null default false,
  rule_version_id uuid references public.compliance_v2_rule_versions(id) on delete restrict,
  activated_at timestamptz,
  activated_by uuid references public.profiles(user_id) on delete set null,
  constraint compliance_v2_activation_pair check (
    (not enabled) or (rule_version_id is not null and activated_at is not null)
  )
);
comment on table public.compliance_v2_activation is
  'Staged rollout metadata ONLY. No runtime scoring references enabled until a separate reviewed activation migration.';
alter table public.compliance_v2_activation enable row level security;
revoke all on public.compliance_v2_activation from public, anon, authenticated;
grant select on public.compliance_v2_activation to authenticated;
grant all on public.compliance_v2_activation to service_role;
drop policy if exists compliance_v2_activation_read_admin on public.compliance_v2_activation;
create policy compliance_v2_activation_read_admin
on public.compliance_v2_activation for select to authenticated
using (private.is_root() or private.has_community_role(community_id,array['ADMIN']::text[]));

-- Function shared by SQL closure logic and deterministic SQL contract checks.
-- Repetition is explicitly a NEW confirmed offence, not a count of follow-ups.
create or replace function private.compliance_v2_confirmed_points(
  p_initial_priority text, p_is_recurrence boolean, p_rules jsonb
) returns integer language plpgsql immutable set search_path='' as $$
declare
  normalized jsonb;
  level text;
  base_points integer;
  extra_points integer;
begin
  normalized := private.validate_compliance_rules_v2(p_rules);
  level := case when p_initial_priority in ('Normal','Atención','Alta','Crítica')
    then p_initial_priority else 'Normal' end;
  base_points := (normalized->'confirmed'->>level)::integer;
  extra_points := case when coalesce(p_is_recurrence,false)
    then (normalized->'recurrence'->>level)::integer else 0 end;
  return least(100,greatest(0,base_points + extra_points));
end;
$$;
revoke all on function private.compliance_v2_confirmed_points(text,boolean,jsonb)
  from public, anon, authenticated;

-- Read-only preparatory calculation for a FUTURE closing trigger.
-- It intentionally does not write a snapshot or modify current v1 deductions.
create or replace function private.compliance_v2_close_candidate(
  p_incident_id uuid, p_v2_rule_version_id uuid
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  case_row public.incidents%rowtype;
  version_row public.compliance_v2_rule_versions%rowtype;
  recurrence_exists boolean := false;
  last_prior_at timestamptz;
  deduction integer;
  excluded boolean;
begin
  select * into case_row from public.incidents where id=p_incident_id;
  if not found then raise exception 'Incidencia no encontrada.'; end if;
  select * into version_row from public.compliance_v2_rule_versions
    where id=p_v2_rule_version_id and community_id=case_row.community_id;
  if not found then raise exception 'Versión v2 no pertenece a la comunidad.'; end if;

  excluded := coalesce(case_row.close_action,'') in
    ('','Sin actuación','Datos corregidos','Anulada','Anulado','Infundada','Infundado');
  if not excluded
     and case_row.responsible_at_event_user_id is not null
     and nullif(btrim(case_row.type),'') is not null then
    select prior.occurred_at into last_prior_at
      from public.incidents prior
     where prior.community_id=case_row.community_id
       and prior.responsible_at_event_user_id=case_row.responsible_at_event_user_id
       and prior.type=case_row.type
       and prior.id<>case_row.id
       and prior.state='Cerrada'
       and coalesce(prior.close_action,'') not in
         ('','Sin actuación','Datos corregidos','Anulada','Anulado','Infundada','Infundado')
       and prior.occurred_at >= case_row.occurred_at -
         make_interval(days => (version_row.rules->>'recurrence_days')::integer)
       and (prior.occurred_at < case_row.occurred_at or
         (prior.occurred_at=case_row.occurred_at and prior.id::text < case_row.id::text))
       and (case_row.event_id is null or prior.event_id is distinct from case_row.event_id)
     order by prior.occurred_at desc,prior.id desc
     limit 1;
    recurrence_exists := last_prior_at is not null;
  end if;
  deduction := case when excluded then 0 else
    private.compliance_v2_confirmed_points(
      case_row.initial_priority,recurrence_exists,version_row.rules) end;

  return jsonb_build_object(
    'incident_id',case_row.id,'community_id',case_row.community_id,
    'rule_version_id',version_row.id,'rule_version',version_row.version,
    'initial_priority',case_row.initial_priority,
    'outcome',case when excluded then 'EXCLUDED' else 'CONFIRMED' end,
    'recurrent',recurrence_exists,'deduction',deduction,'draft',true
  );
end;
$$;
revoke all on function private.compliance_v2_close_candidate(uuid,uuid)
  from public, anon, authenticated;

-- Deliberately NO INSERT into compliance_v2_activation,
-- NO UPDATE to incidents, NO new trigger, NO publishing, NO data backfill.
