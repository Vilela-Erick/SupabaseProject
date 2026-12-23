-- The existing Team flow can delete a registered worker. Its FK action clears
-- project_members.worker_id without calling a draft RPC. Advance a draft's
-- revision only for that unlink, not when the save RPC rearranges live workers.
create or replace function inwu_private.bump_draft_after_worker_unlink()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  -- The existing worker DELETE is allowed to an authenticated owner, while
  -- projects have no direct client UPDATE grant. The trigger can touch only
  -- the draft related to the old membership. Trusted maintenance has no JWT.
  if v_actor is not null and v_actor <> old.owner_id then
    raise sqlstate 'IW404' using message = 'Integrante no encontrado.';
  end if;
  if new.owner_id is distinct from old.owner_id or new.project_id is distinct from old.project_id then
    raise sqlstate 'IW422' using message = 'La relación del integrante no es válida.';
  end if;
  if not exists (
    select 1 from public.workers as w
    where w.id = old.worker_id and w.owner_id = old.owner_id
  ) then
    update public.projects as p set updated_at = p.updated_at
    where p.id = new.project_id and p.owner_id = new.owner_id and p.planning_state = 'draft';
  end if;
  return null;
end;
$$;

drop trigger if exists bump_draft_after_worker_unlink on public.project_members;
create trigger bump_draft_after_worker_unlink
after update of worker_id on public.project_members
for each row
when (old.worker_id is not null and new.worker_id is null)
execute function inwu_private.bump_draft_after_worker_unlink();

revoke all on function inwu_private.bump_draft_after_worker_unlink()
  from public, anon, authenticated, service_role;
