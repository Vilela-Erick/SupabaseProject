create schema inwu_private;
revoke all on schema inwu_private from public;
grant usage on schema inwu_private to authenticated;

create function inwu_private.board(p_project_id uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'project', to_jsonb(p),
    'tasks', coalesce((
      select jsonb_agg(to_jsonb(t) || jsonb_build_object(
        'dependency_ids', deps.ids,
        'is_blocked', deps.pending
      ) order by t.position)
      from public.tasks as t
      cross join lateral (
        select coalesce(jsonb_agg(prerequisite.id order by prerequisite.position), '[]'::jsonb) as ids,
          coalesce(bool_or(prerequisite.status <> 'done'), false) as pending
        from public.task_dependencies as d
        join public.tasks as prerequisite
          on prerequisite.project_id = d.project_id and prerequisite.id = d.depends_on_task_id
        where d.project_id = t.project_id and d.task_id = t.id
      ) as deps
      where t.project_id = p.id
    ), '[]'::jsonb)
  )
  from public.projects as p
  where p.id = p_project_id;
$$;

create function public.get_project_board(p_project_id uuid)
returns jsonb
language plpgsql stable
set search_path = ''
as $$
declare
  v_board jsonb := inwu_private.board(p_project_id);
begin
  if v_board is null then
    raise sqlstate 'IW404' using message = 'Proyecto no encontrado.';
  end if;
  return v_board;
end;
$$;

create function public.set_task_status(p_task_id uuid, p_status text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_project_id uuid;
  v_current public.task_status;
begin
  -- Shared with plan creation so finishing tasks cannot race the load snapshot.
  perform pg_advisory_xact_lock(hashtextextended('inwu:' || v_owner::text, 0));

  select t.project_id, t.status into v_project_id, v_current
  from public.tasks as t
  join public.projects as p on p.id = t.project_id
  where t.id = p_task_id and p.owner_id = v_owner
  for update of t;

  if not found then
    raise sqlstate 'IW404' using message = 'Tarea no encontrada.';
  end if;
  if p_status = v_current::text then
    return inwu_private.board(v_project_id);
  end if;
  if p_status is null or p_status not in ('todo', 'in_progress', 'done') then
    raise sqlstate 'IW422' using message = 'Estado inválido.';
  end if;
  if p_status in ('in_progress', 'done') and exists (
    select 1 from public.task_dependencies as d
    join public.tasks as prerequisite
      on prerequisite.project_id = d.project_id and prerequisite.id = d.depends_on_task_id
    where d.project_id = v_project_id and d.task_id = p_task_id and prerequisite.status <> 'done'
  ) then
    raise sqlstate 'IW409' using message = 'La tarea tiene dependencias pendientes.';
  end if;
  if not (
    (v_current = 'todo' and p_status = 'in_progress')
    or (v_current = 'in_progress' and p_status in ('todo', 'done'))
  ) then
    raise sqlstate 'IW422' using message = 'Transición inválida.';
  end if;

  update public.tasks set status = p_status::public.task_status where id = p_task_id;
  return inwu_private.board(v_project_id);
end;
$$;

-- Only the Edge Function can submit a plan, after validating its dependency graph.
create function public.create_interface_plan(p_owner_id uuid, p_analysis jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_project_id uuid;
  v_task record;
  v_skills public.skill[];
  v_assignee uuid;
  v_task_id uuid;
  v_ids jsonb := '{}'::jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('inwu:' || p_owner_id::text, 0));

  if jsonb_typeof(p_analysis->'tasks') is distinct from 'array'
    or jsonb_array_length(p_analysis->'tasks') = 0 then
    raise check_violation using message = 'El plan debe contener tareas.';
  end if;

  insert into public.projects (owner_id, title)
  values (p_owner_id, p_analysis->>'title')
  returning id into v_project_id;

  for v_task in
    select item, (ordinality - 1)::integer as position
    from jsonb_array_elements(p_analysis->'tasks') with ordinality as input(item, ordinality)
    order by ordinality
  loop
    select array_agg(value::public.skill order by ordinality) into v_skills
    from jsonb_array_elements_text(v_task.item->'required_skills') with ordinality;

    -- Visible inserts from earlier iterations already count towards the load.
    select w.id into v_assignee
    from public.workers as w
    where w.owner_id = p_owner_id and w.skills && v_skills
    order by (
      select count(*) from unnest(w.skills) as s(skill) where s.skill = any(v_skills)
    ) desc, (
      select count(*) from public.tasks as t
      join public.projects as p on p.id = t.project_id
      where p.owner_id = p_owner_id and t.assignee_id = w.id and t.status in ('todo', 'in_progress')
    ), w.id
    limit 1;

    insert into public.tasks (project_id, title, description, required_skills, assignee_id, position)
    values (v_project_id, v_task.item->>'title', v_task.item->>'description', v_skills, v_assignee, v_task.position)
    returning id into v_task_id;

    if v_ids ? (v_task.item->>'ref') then
      raise check_violation using message = 'Referencia de tarea duplicada.';
    end if;
    v_ids := v_ids || jsonb_build_object(v_task.item->>'ref', v_task_id);
  end loop;

  insert into public.task_dependencies (project_id, task_id, depends_on_task_id)
  select v_project_id, (v_ids->>(item->>'ref'))::uuid, (v_ids->>prerequisite.ref)::uuid
  from jsonb_array_elements(p_analysis->'tasks') as input(item)
  cross join lateral jsonb_array_elements_text(item->'depends_on') as prerequisite(ref);

  return inwu_private.board(v_project_id);
end;
$$;

revoke all on function inwu_private.board(uuid) from public, anon, authenticated, service_role;
grant execute on function inwu_private.board(uuid) to authenticated;
revoke all on function public.get_project_board(uuid),
  public.set_task_status(uuid, text), public.create_interface_plan(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.get_project_board(uuid), public.set_task_status(uuid, text) to authenticated;
grant execute on function public.create_interface_plan(uuid, jsonb) to service_role;
