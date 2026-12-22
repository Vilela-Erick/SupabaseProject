-- A worker FK unlink cannot change membership during a generation lease.
create or replace function inwu_private.bump_draft_after_worker_unlink()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_state text;
begin
  if v_actor is not null and v_actor <> old.owner_id then
    raise sqlstate 'IW404' using message = 'Integrante no encontrado.';
  end if;
  if new.owner_id is distinct from old.owner_id or new.project_id is distinct from old.project_id then
    raise sqlstate 'IW422' using message = 'La relación del integrante no es válida.';
  end if;
  if not exists (select 1 from public.workers w where w.id=old.worker_id and w.owner_id=old.owner_id) then
    select planning_state into v_state from public.projects where id=new.project_id and owner_id=new.owner_id for update;
    if v_state='planning' then
      raise sqlstate 'IW409' using message='El integrante pertenece a una planificación en curso.';
    end if;
    if v_state='draft' then
      update public.projects set updated_at=updated_at where id=new.project_id and owner_id=new.owner_id;
    end if;
  end if;
  return null;
end;
$$;

revoke all on function inwu_private.bump_draft_after_worker_unlink() from public, anon, authenticated, service_role;
