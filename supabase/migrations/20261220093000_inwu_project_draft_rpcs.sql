-- Draft persistence. The browser can read its own rows; mutations are restricted
-- to these authenticated operations and never write to Storage or create tasks.

create function inwu_private.validate_draft_information(
  p_title text, p_description text, p_objective text, p_wizard_step integer
)
returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v_title text := regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if v_title is null or char_length(v_title) not between 1 and 100 then
    raise sqlstate 'IW422' using message = 'El nombre debe tener entre 1 y 100 caracteres.';
  end if;
  if char_length(p_description) > 2000 or char_length(p_objective) > 2000 then
    raise sqlstate 'IW422' using message = 'La descripción y el objetivo admiten hasta 2000 caracteres.';
  end if;
  if p_wizard_step is null or p_wizard_step not between 1 and 4 then
    raise sqlstate 'IW422' using message = 'El paso del asistente no es válido.';
  end if;
  return v_title;
end;
$$;

-- This helper runs within the transaction and privileges of its public caller.
-- It validates the complete desired relation lists before synchronizing them.
create function inwu_private.save_draft_relations(
  p_project_id uuid, p_owner_id uuid, p_technologies text[], p_members jsonb
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_technologies text[];
  v_member jsonb;
  v_members jsonb := '[]'::jsonb;
  v_member_ids uuid[] := '{}';
  v_worker_ids uuid[] := '{}';
  v_id uuid;
  v_worker_id uuid;
  v_name text;
  v_skills public.skill[];
  v_hours numeric;
begin
  if p_technologies is null or coalesce(array_ndims(p_technologies), 1) <> 1 then
    raise sqlstate 'IW422' using message = 'Las tecnologías deben ser una lista de nombres.';
  end if;
  v_technologies := array(
    select regexp_replace(technology, '^[[:space:]]+|[[:space:]]+$', '', 'g')
    from unnest(p_technologies) as t(technology)
  );
  if exists (
    select 1 from unnest(v_technologies) as t(technology)
    where technology is null or char_length(technology) not between 1 and 50
  ) then
    raise sqlstate 'IW422' using message = 'Cada tecnología debe tener entre 1 y 50 caracteres.';
  end if;
  if cardinality(v_technologies) <> (
    select count(distinct lower(technology)) from unnest(v_technologies) as t(technology)
  ) then
    raise sqlstate 'IW422' using message = 'Las tecnologías no pueden estar duplicadas.';
  end if;

  if jsonb_typeof(p_members) is distinct from 'array' then
    raise sqlstate 'IW422' using message = 'Los integrantes deben ser una lista.';
  end if;
  for v_member in select value from jsonb_array_elements(p_members)
  loop
    if jsonb_typeof(v_member) is distinct from 'object'
       or jsonb_typeof(v_member->'id') is distinct from 'string'
       or jsonb_typeof(v_member->'name') is distinct from 'string'
       or jsonb_typeof(v_member->'skills') is distinct from 'array'
       or jsonb_typeof(v_member->'availability_hours') is distinct from 'number'
       or (v_member ? 'worker_id' and jsonb_typeof(v_member->'worker_id') not in ('string', 'null')) then
      raise sqlstate 'IW422' using message = 'Los datos del integrante no son válidos.';
    end if;
    if exists (
      select 1 from jsonb_object_keys(v_member) as k(key)
      where key not in ('id', 'worker_id', 'name', 'skills', 'availability_hours')
    ) then
      raise sqlstate 'IW422' using message = 'El integrante contiene campos no admitidos.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_member->'skills') as s(value)
      where jsonb_typeof(value) is distinct from 'string'
    ) then
      raise sqlstate 'IW422' using message = 'Las habilidades deben pertenecer al catálogo.';
    end if;
    begin
      v_id := (v_member->>'id')::uuid;
      v_worker_id := (v_member->>'worker_id')::uuid;
      select array_agg(value::public.skill order by ordinality) into v_skills
      from jsonb_array_elements_text(v_member->'skills') with ordinality as s(value, ordinality);
      v_hours := (v_member->>'availability_hours')::numeric;
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise sqlstate 'IW422' using message = 'El identificador, las habilidades o la disponibilidad no son válidos.';
    end;
    v_name := regexp_replace(v_member->>'name', '^[[:space:]]+|[[:space:]]+$', '', 'g');
    if char_length(v_name) not between 1 and 100 or public.valid_skills(v_skills) is distinct from true then
      raise sqlstate 'IW422' using message = 'Cada integrante requiere un nombre y habilidades válidas, sin duplicados.';
    end if;
    if v_hours not between 0 and 168 or v_hours <> trunc(v_hours) then
      raise sqlstate 'IW422' using message = 'La disponibilidad debe ser un número entero de 0 a 168 horas.';
    end if;
    if v_id = any(v_member_ids) or (v_worker_id is not null and v_worker_id = any(v_worker_ids)) then
      raise sqlstate 'IW422' using message = 'No se permiten integrantes ni trabajadores duplicados.';
    end if;
    if v_worker_id is not null then
      perform 1 from public.workers as w
      where w.id = v_worker_id and w.owner_id = p_owner_id
      for key share;
      if not found then
        raise sqlstate 'IW422' using message = 'El trabajador no está disponible en tu espacio de trabajo.';
      end if;
      v_worker_ids := array_append(v_worker_ids, v_worker_id);
    end if;
    v_member_ids := array_append(v_member_ids, v_id);
    v_members := v_members || jsonb_build_array(jsonb_build_object(
      'id', v_id, 'worker_id', v_worker_id, 'name', v_name,
      'skills', v_skills, 'availability_hours', v_hours::smallint
    ));
  end loop;

  delete from public.project_technologies as t
  where t.project_id = p_project_id and t.owner_id = p_owner_id
    and not (t.name = any(v_technologies));
  insert into public.project_technologies(project_id, owner_id, name)
  select p_project_id, p_owner_id, technology from unnest(v_technologies) as t(technology)
  on conflict (project_id, name) do nothing;

  delete from public.project_members as m
  where m.project_id = p_project_id and m.owner_id = p_owner_id
    and not (m.id = any(v_member_ids));

  -- Clear only changed associations first so swapping two workers does not
  -- collide with the immediate unique (project_id, worker_id) constraint.
  update public.project_members as m set worker_id = null
  from jsonb_to_recordset(v_members) as incoming(id uuid, worker_id uuid)
  where m.id = incoming.id and m.project_id = p_project_id and m.owner_id = p_owner_id
    and m.worker_id is not null and m.worker_id is distinct from incoming.worker_id;

  update public.project_members as m
  set worker_id = incoming.worker_id, name = incoming.name,
      skills = incoming.skills, availability_hours = incoming.availability_hours
  from jsonb_to_recordset(v_members) as incoming(
    id uuid, worker_id uuid, name text, skills public.skill[], availability_hours smallint
  )
  where m.id = incoming.id and m.project_id = p_project_id and m.owner_id = p_owner_id
    and (m.worker_id, m.name, m.skills, m.availability_hours) is distinct from
        (incoming.worker_id, incoming.name, incoming.skills, incoming.availability_hours);

  insert into public.project_members(id, project_id, owner_id, worker_id, name, skills, availability_hours)
  select incoming.id, p_project_id, p_owner_id, incoming.worker_id, incoming.name,
         incoming.skills, incoming.availability_hours
  from jsonb_to_recordset(v_members) as incoming(
    id uuid, worker_id uuid, name text, skills public.skill[], availability_hours smallint
  )
  where not exists (
    select 1 from public.project_members as m
    where m.id = incoming.id and m.project_id = p_project_id and m.owner_id = p_owner_id
  );
exception when unique_violation or foreign_key_violation or check_violation or not_null_violation then
  -- Do not expose a conflicting ID or another owner's row in PostgreSQL details.
  raise sqlstate 'IW422' using message = 'No se pudieron asociar las tecnologías o los integrantes.';
end;
$$;

create function inwu_private.lock_project_draft(
  p_project_id uuid, p_owner_id uuid, p_expected_revision bigint
)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_revision bigint;
begin
  if p_expected_revision is null or p_expected_revision < 1 then
    raise sqlstate 'IW422' using message = 'La revisión esperada no es válida.';
  end if;
  select p.revision into v_revision
  from public.projects as p
  where p.id = p_project_id and p.owner_id = p_owner_id and p.planning_state = 'draft'
  for update;
  if not found then
    raise sqlstate 'IW404' using message = 'Borrador no encontrado.';
  end if;
  if v_revision <> p_expected_revision then
    raise sqlstate 'IW409' using
      message = 'El borrador ha cambiado desde la última lectura.',
      detail = jsonb_build_object('reason', 'revision_conflict', 'current_revision', v_revision)::text;
  end if;
  return v_revision;
end;
$$;

-- Owner-scoped read: the existing RLS policies suffice, so no SECURITY DEFINER.
create function public.get_project_draft(p_project_id uuid)
returns jsonb
language plpgsql stable
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_draft jsonb;
begin
  if v_owner is null then
    raise sqlstate 'IW401' using message = 'Se requiere una sesión válida.';
  end if;
  select jsonb_build_object(
    'project', to_jsonb(p),
    'technologies', coalesce((
      select jsonb_agg(t.name order by lower(t.name), t.name)
      from public.project_technologies as t
      where t.project_id = p.id and t.owner_id = v_owner
    ), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.created_at, m.id)
      from public.project_members as m
      where m.project_id = p.id and m.owner_id = v_owner
    ), '[]'::jsonb),
    'designs', coalesce((
      select jsonb_agg(to_jsonb(d) order by d.position, d.id)
      from public.project_designs as d
      where d.project_id = p.id and d.owner_id = v_owner and d.upload_state <> 'deleted'
    ), '[]'::jsonb)
  ) into v_draft
  from public.projects as p
  where p.id = p_project_id and p.owner_id = v_owner and p.planning_state = 'draft';
  if v_draft is null then
    raise sqlstate 'IW404' using message = 'Borrador no encontrado.';
  end if;
  return v_draft;
end;
$$;

create function public.create_project_draft(
  p_request_id uuid, p_title text, p_description text default null,
  p_objective text default null, p_wizard_step integer default 1,
  p_technologies text[] default '{}', p_members jsonb default '[]'
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_project_id uuid;
  v_title text;
begin
  if v_owner is null then
    raise sqlstate 'IW401' using message = 'Se requiere una sesión válida.';
  end if;
  if p_request_id is null then
    raise sqlstate 'IW422' using message = 'Se requiere el identificador de la solicitud.';
  end if;

  select p.id into v_project_id
  from public.projects as p
  where p.owner_id = v_owner and p.draft_request_id = p_request_id;
  if found then
    -- A replay never reapplies its payload or resets a newer revision.
    return public.get_project_draft(v_project_id);
  end if;

  v_title := inwu_private.validate_draft_information(p_title, p_description, p_objective, p_wizard_step);
  insert into public.projects(owner_id, title, description, objective, planning_state, wizard_step, draft_request_id)
  values (v_owner, v_title, p_description, p_objective, 'draft', p_wizard_step, p_request_id)
  on conflict (owner_id, draft_request_id) where draft_request_id is not null do nothing
  returning id into v_project_id;

  if not found then
    -- Concurrent creation with the same key has already won the unique index.
    select p.id into v_project_id
    from public.projects as p
    where p.owner_id = v_owner and p.draft_request_id = p_request_id;
    return public.get_project_draft(v_project_id);
  end if;

  perform inwu_private.save_draft_relations(v_project_id, v_owner, p_technologies, p_members);
  return public.get_project_draft(v_project_id);
end;
$$;

create function public.update_project_draft(
  p_project_id uuid, p_expected_revision bigint, p_title text,
  p_description text, p_objective text, p_wizard_step integer,
  p_technologies text[], p_members jsonb
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_title text;
begin
  if v_owner is null then
    raise sqlstate 'IW401' using message = 'Se requiere una sesión válida.';
  end if;
  perform inwu_private.lock_project_draft(p_project_id, v_owner, p_expected_revision);
  v_title := inwu_private.validate_draft_information(p_title, p_description, p_objective, p_wizard_step);

  -- One update of the parent invokes the existing revision trigger exactly once.
  update public.projects
  set title = v_title, description = p_description, objective = p_objective, wizard_step = p_wizard_step
  where id = p_project_id and owner_id = v_owner;
  perform inwu_private.save_draft_relations(p_project_id, v_owner, p_technologies, p_members);
  return public.get_project_draft(p_project_id);
end;
$$;

create function public.delete_project_draft(p_project_id uuid, p_expected_revision bigint)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_revision bigint;
begin
  if v_owner is null then
    raise sqlstate 'IW401' using message = 'Se requiere una sesión válida.';
  end if;
  v_revision := inwu_private.lock_project_draft(p_project_id, v_owner, p_expected_revision);
  -- Even deleted/tentative metadata must survive until Storage reconciliation.
  if exists (select 1 from public.project_designs as d where d.project_id = p_project_id and d.owner_id = v_owner) then
    raise sqlstate 'IW409' using
      message = 'El borrador contiene diseños que requieren limpieza de Storage.',
      detail = jsonb_build_object('reason', 'designs_associated', 'current_revision', v_revision)::text;
  end if;
  delete from public.projects where id = p_project_id and owner_id = v_owner;
  return jsonb_build_object('project_id', p_project_id, 'revision', v_revision, 'deleted', true);
end;
$$;

revoke all on function
  inwu_private.validate_draft_information(text, text, text, integer),
  inwu_private.save_draft_relations(uuid, uuid, text[], jsonb),
  inwu_private.lock_project_draft(uuid, uuid, bigint)
  from public, anon, authenticated, service_role;

revoke all on function
  public.get_project_draft(uuid),
  public.create_project_draft(uuid, text, text, text, integer, text[], jsonb),
  public.update_project_draft(uuid, bigint, text, text, text, integer, text[], jsonb),
  public.delete_project_draft(uuid, bigint)
  from public, anon, authenticated, service_role;
grant execute on function
  public.get_project_draft(uuid),
  public.create_project_draft(uuid, text, text, text, integer, text[], jsonb),
  public.update_project_draft(uuid, bigint, text, text, text, integer, text[], jsonb),
  public.delete_project_draft(uuid, bigint)
  to authenticated;
