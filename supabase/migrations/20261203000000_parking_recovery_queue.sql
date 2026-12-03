-- Recovery queue for all open incidents created since 2026-12-01, with optional obsolete provenance.
-- Separate from parking_notification_outbox to avoid UNIQUE conflicts with historical obsolete records.
-- Only for incidents created from 2026-12-01 00:00 Europe/Madrid that remain 'Abierta'.

create table public.parking_recovery_queue (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  incident_id uuid not null references public.incidents(id) on delete cascade,
  recipient_email text not null,
  recipient_kind text not null check (recipient_kind in ('ADMIN')),
  state text not null default 'pending' check (state in ('pending','sending','sent','failed')),
  attempts int not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  last_error text,
  provider_message_id text,
  attachment_path text,
  original_obsolete_id uuid, -- reference to historical obsolete record if exists
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (community_id, incident_id, recipient_email) -- idempotency key for recovery
);

create index parking_recovery_queue_work_idx
  on public.parking_recovery_queue(state, next_attempt_at)
  where state in ('pending','failed');

alter table public.parking_recovery_queue enable row level security;
revoke all on public.parking_recovery_queue from public, anon, authenticated;
grant all on public.parking_recovery_queue to service_role;

comment on table public.parking_recovery_queue is
 'Recovery queue for incident.created notifications from 2026-12-01 onwards.
  Separate from outbox to preserve 139 historical obsolete records intact.
  UNIQUE constraint allows idempotent recovery without modifying obsolete records.';

-- Function to queue recovery notifications
create or replace function private.parking_queue_recovery_notification(
  target_community uuid,
  target_incident uuid,
  target_recipient_email text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  incident_state text;
  incident_created_at timestamptz;
begin
  select i.state, i.created_at into incident_state, incident_created_at
    from public.incidents i
   where i.id = target_incident
     and i.community_id = target_community;

  if incident_state is null then
    raise exception 'Incidente no encontrado en la comunidad indicada';
  end if;
  if incident_state <> 'Abierta' then
    raise exception 'Solo se recuperan incidencias en estado Abierta';
  end if;
  if incident_created_at < '2026-12-01T00:00:00+01:00'::timestamptz then
    raise exception 'Solo se recuperan incidencias desde el 01/12/2026 Europe/Madrid';
  end if;

  insert into public.parking_recovery_queue
    (community_id, incident_id, recipient_email, recipient_kind)
  select target_community, target_incident, lower(trim(p.email)), 'ADMIN'
    from public.community_members cm
    join public.profiles p on p.user_id = cm.user_id
   where cm.community_id = target_community
     and cm.state = 'Activo'
     and 'ADMIN' = any(cm.roles)
     and p.state = 'Activo'
     and lower(trim(p.email)) = lower(trim(target_recipient_email))
     and p.email ~* '^[^ @]+@[^ @]+[.][^ @]+$'
     and not exists (
       select 1 from public.parking_notification_outbox o
        where o.community_id = target_community
          and o.entity_id = target_incident
          and o.event_type = 'incident.created'
          and lower(trim(o.recipient_email)) = lower(trim(p.email))
          and o.state <> 'obsolete'
     )
  on conflict (community_id, incident_id, recipient_email) do nothing;
end;
$$;

revoke all on function private.parking_queue_recovery_notification(uuid,uuid,text)
  from public, anon, authenticated;
grant execute on function private.parking_queue_recovery_notification(uuid,uuid,text)
  to service_role;
