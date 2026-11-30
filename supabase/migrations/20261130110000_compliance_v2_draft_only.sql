-- PREPARATORY ONLY: compliance v2 draft rules. No activation, no incident rewrites.
-- PRE and PRO share one database: apply only after explicit approval.
create table if not exists public.compliance_v2_rule_versions (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  version integer not null check (version>0),
  rules jsonb not null,
  reason text not null check (char_length(btrim(reason)) between 8 and 500),
  created_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  unique (community_id, version)
);
comment on table public.compliance_v2_rule_versions is
  'DRAFT-ONLY compliance v2 policy versions: never used for scoring until a separately approved activation migration.';

alter table public.compliance_v2_rule_versions enable row level security;
revoke all on public.compliance_v2_rule_versions from public, anon, authenticated;
grant select on public.compliance_v2_rule_versions to authenticated;
grant all on public.compliance_v2_rule_versions to service_role;
drop policy if exists compliance_v2_drafts_read on public.compliance_v2_rule_versions;
create policy compliance_v2_drafts_read
on public.compliance_v2_rule_versions for select to authenticated
using (private.is_root() or private.is_community_member(community_id));

create or replace function private.default_compliance_rules_v2()
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object(
    'open',jsonb_build_object('Normal',2,'Atención',4,'Alta',6,'Crítica',10),
    'confirmed',jsonb_build_object('Normal',5,'Atención',8,'Alta',12,'Crítica',20),
    'recurrence',jsonb_build_object('Normal',2,'Atención',3,'Alta',4,'Crítica',6),
    'recurrence_days',90,'window_days',365,
    'recovery_days',30,'recovery_step',5,'max_confirmed_followups',4
  );
$$;
revoke all on function private.default_compliance_rules_v2() from public, anon, authenticated;

create or replace function private.validate_compliance_rules_v2(input jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  defaults jsonb := private.default_compliance_rules_v2();
  normalized jsonb := '{}'::jsonb;
  group_name text;
  priority_name text;
  num integer;
  props jsonb;
begin
  if input is null or jsonb_typeof(input)<>'object' then
    raise exception 'La política v2 debe ser un objeto JSON.';
  end if;
  foreach group_name in array array['open','confirmed','recurrence'] loop
    if input ? group_name and jsonb_typeof(input->group_name)<>'object' then
      raise exception '% debe ser un objeto por prioridades.', group_name;
    end if;
    props := '{}'::jsonb;
    foreach priority_name in array array['Normal','Atención','Alta','Crítica'] loop
      begin
        num := coalesce((input->group_name->>priority_name)::integer,
                        (defaults->group_name->>priority_name)::integer);
      exception when others then
        raise exception 'Valor no válido para %.%.',group_name,priority_name;
      end;
      if num not between 0 and 100 then
        raise exception '%.% debe estar entre 0 y 100.',group_name,priority_name;
      end if;
      props := props || jsonb_build_object(priority_name,num);
    end loop;
    normalized := normalized || jsonb_build_object(group_name,props);
  end loop;
  foreach group_name in array array[
    'recurrence_days','window_days','recovery_days','recovery_step','max_confirmed_followups'
  ] loop
    begin
      num := coalesce((input->>group_name)::integer,(defaults->>group_name)::integer);
    exception when others then
      raise exception 'Valor no válido para %.',group_name;
    end;
    if (group_name='recurrence_days' and num not between 1 and 3650)
      or (group_name='window_days' and num not between 30 and 3650)
      or (group_name='recovery_days' and num not between 1 and 3650)
      or (group_name='recovery_step' and num not between 0 and 100)
      or (group_name='max_confirmed_followups' and num not between 0 and 20)
    then
      raise exception 'Valor fuera de límites para %.',group_name;
    end if;
    normalized := normalized || jsonb_build_object(group_name,num);
  end loop;
  return normalized;
end;
$$;
revoke all on function private.validate_compliance_rules_v2(jsonb) from public, anon, authenticated;

create or replace function public.parking_get_compliance_v2_draft(p_community_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare latest public.compliance_v2_rule_versions%rowtype;
begin
  if not (private.is_root() or private.is_community_member(p_community_id)) then
    raise exception 'No tienes permisos para consultar estas reglas.';
  end if;
  select * into latest from public.compliance_v2_rule_versions
   where community_id=p_community_id order by version desc limit 1;
  if not found then
    return jsonb_build_object('version',0,'rules',private.default_compliance_rules_v2(),
      'reason','Propuesta inicial pendiente de aprobación','draft',true);
  end if;
  return jsonb_build_object('id',latest.id,'version',latest.version,'rules',latest.rules,
    'reason',latest.reason,'created_at',latest.created_at,'draft',true);
end;
$$;
revoke all on function public.parking_get_compliance_v2_draft(uuid) from public, anon;
grant execute on function public.parking_get_compliance_v2_draft(uuid) to authenticated, service_role;

create or replace function public.parking_save_compliance_v2_draft(
  p_community_id uuid,p_rules jsonb,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare normalized jsonb;
  next_version integer;
  latest public.compliance_v2_rule_versions%rowtype;
  actor_email text;
begin
  if not (private.is_root() or private.has_community_role(
       p_community_id,array['ADMIN']::text[])) then
    raise exception 'Acceso exclusivo ADMIN.';
  end if;
  if char_length(btrim(coalesce(p_reason,''))) not between 8 and 500 then
    raise exception 'Motivo entre 8 y 500 caracteres.';
  end if;
  normalized := private.validate_compliance_rules_v2(p_rules);
  perform pg_advisory_xact_lock(hashtextextended('compliance-v2:'||p_community_id::text,0));
  select coalesce(max(version),0)+1 into next_version
    from public.compliance_v2_rule_versions where community_id=p_community_id;
  insert into public.compliance_v2_rule_versions(
    community_id,version,rules,reason,created_by
  ) values (p_community_id,next_version,normalized,btrim(p_reason),auth.uid())
  returning * into latest;
  select email into actor_email from public.profiles where user_id=auth.uid();
  insert into public.audit_log(
    community_id,user_id,actor_email,action,entity,entity_id,observations,metadata
  ) values (
    p_community_id,auth.uid(),actor_email,'CREATE','ComplianceV2Draft',latest.id,
    btrim(p_reason),jsonb_build_object('version',next_version,'rules',normalized,'draft',true)
  );
  return jsonb_build_object('id',latest.id,'version',latest.version,
    'rules',latest.rules,'reason',latest.reason,'created_at',latest.created_at,'draft',true);
end;
$$;
revoke all on function public.parking_save_compliance_v2_draft(uuid,jsonb,text)
  from public, anon;
grant execute on function public.parking_save_compliance_v2_draft(uuid,jsonb,text)
  to authenticated;

-- Intentionally absent: activation flag, incident trigger override, backfill, and any
-- modification to v1 compliance_rule_versions or existing frozen deductions.
