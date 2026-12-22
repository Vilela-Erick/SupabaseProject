-- A fenced lease makes interrupted generation recoverable without duplicate plans.
alter table public.projects add column planning_token uuid,
  add column planning_until timestamptz,
  add constraint projects_planning_lease check (
    (planning_state = 'planning' and planning_token is not null and planning_until is not null)
    or (planning_state <> 'planning' and planning_token is null and planning_until is null)
  );

create or replace function public.get_project_draft(p_project_id uuid)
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
  where p.id = p_project_id and p.owner_id = v_owner and p.planning_state in ('draft', 'planning');
  if v_draft is null then
    raise sqlstate 'IW404' using message = 'Borrador no encontrado.';
  end if;
  return v_draft;
end;
$$;

create function public.begin_project_planning(p_owner uuid, p_project uuid, p_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.projects; token uuid := gen_random_uuid();
begin
  select * into p from public.projects where id=p_project and owner_id=p_owner and draft_request_id is not null for update;
  if not found then raise sqlstate 'IW404' using message='Proyecto no encontrado.'; end if;
  if p.planning_state='planned' then return jsonb_build_object('board', inwu_private.board(p_project)); end if;
  if p.revision is distinct from p_revision then
    raise sqlstate 'IW409' using message='El proyecto cambi?.', detail=jsonb_build_object('reason','revision_conflict','current_revision',p.revision)::text;
  end if;
  if p.planning_state='planning' and p.planning_until > clock_timestamp() then
    raise sqlstate 'IW409' using message='Ya hay una planificaci?n en curso.', detail='{"reason":"planning_in_progress"}';
  end if;
  if p.discard_revision is not null or p.wizard_step <> 4 or not exists (
    select 1 from public.project_designs where project_id=p_project and upload_state='ready'
  ) or exists (select 1 from public.project_designs where project_id=p_project and upload_state not in ('ready','deleted')) then
    raise sqlstate 'IW422' using message='Completa la revisi?n y confirma todos los dise?os.';
  end if;
  update public.projects set planning_state='planning', planning_token=token, planning_until=clock_timestamp()+interval '5 minutes'
    where id=p_project returning * into p;
  return jsonb_build_object('token',token,'project',to_jsonb(p),
    'technologies',coalesce((select jsonb_agg(name order by name) from public.project_technologies where project_id=p_project),'[]'::jsonb),
    'members',coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from public.project_members m where m.project_id=p_project),'[]'::jsonb),
    'designs',(select jsonb_agg(to_jsonb(d) order by d.position) from public.project_designs d where d.project_id=p_project and d.upload_state='ready'));
end; $$;

create function public.fail_project_planning(p_owner uuid,p_project uuid,p_token uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.projects set planning_state='draft', planning_token=null, planning_until=null
    where id=p_project and owner_id=p_owner and planning_state='planning' and planning_token=p_token;
  return found;
end; $$;

create function public.finish_project_planning(p_owner uuid,p_project uuid,p_token uuid,p_analysis jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.projects;
  m record;
  v_worker uuid;
  v_task record;
  v_skills public.skill[];
  v_assignee uuid;
  v_task_id uuid;
  v_ids jsonb := '{}'::jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('inwu:' || p_owner::text, 0));
  select * into p from public.projects where id=p_project and owner_id=p_owner and draft_request_id is not null for update;
  if not found then raise sqlstate 'IW404' using message='Proyecto no encontrado.'; end if;
  if p.planning_state='planned' then return inwu_private.board(p_project); end if;
  if p.planning_state <> 'planning' or p.planning_token is distinct from p_token or p.planning_until <= clock_timestamp() then
    raise sqlstate 'IW409' using message='La operaci?n de planificaci?n expir?.';
  end if;
  if jsonb_typeof(p_analysis->'tasks') is distinct from 'array' or jsonb_array_length(p_analysis->'tasks') not between 1 and 50 then
    raise sqlstate 'IW422' using message='Plan inv?lido.';
  end if;
  -- New worker identities are created only in the same transaction as the plan.
  for m in select * from public.project_members where project_id=p_project and worker_id is null order by id loop
    insert into public.workers(owner_id,name,skills) values (p_owner,m.name,m.skills) returning id into v_worker;
    update public.project_members set worker_id=v_worker where id=m.id;
  end loop;
  for v_task in select item,(ordinality-1)::integer position
    from jsonb_array_elements(p_analysis->'tasks') with ordinality as input(item,ordinality) order by ordinality loop
    select array_agg(value::public.skill order by ordinality) into v_skills
      from jsonb_array_elements_text(v_task.item->'required_skills') with ordinality;
    select member.worker_id into v_assignee from public.project_members member
      where member.project_id=p_project and member.availability_hours>0 and member.skills && v_skills
      order by (select count(*) from unnest(member.skills) s(skill) where s.skill=any(v_skills)) desc,
        (select count(*)::numeric from public.tasks t join public.projects pr on pr.id=t.project_id
          where pr.owner_id=p_owner and t.assignee_id=member.worker_id and t.status in ('todo','in_progress')) / member.availability_hours,
        member.worker_id limit 1;
    insert into public.tasks(project_id,title,description,required_skills,assignee_id,position)
      values(p_project,v_task.item->>'title',v_task.item->>'description',v_skills,v_assignee,v_task.position) returning id into v_task_id;
    if v_ids ? (v_task.item->>'ref') then raise check_violation using message='Referencia duplicada.'; end if;
    v_ids := v_ids || jsonb_build_object(v_task.item->>'ref',v_task_id);
  end loop;
  insert into public.task_dependencies(project_id,task_id,depends_on_task_id)
    select p_project,(v_ids->>(item->>'ref'))::uuid,(v_ids->>prerequisite.ref)::uuid
    from jsonb_array_elements(p_analysis->'tasks') input(item)
    cross join lateral jsonb_array_elements_text(item->'depends_on') prerequisite(ref);
  update public.projects set planning_state='planned',planning_token=null,planning_until=null where id=p_project;
  return inwu_private.board(p_project);
end; $$;

revoke all on function public.begin_project_planning(uuid,uuid,bigint), public.fail_project_planning(uuid,uuid,uuid),
  public.finish_project_planning(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.begin_project_planning(uuid,uuid,bigint), public.fail_project_planning(uuid,uuid,uuid),
  public.finish_project_planning(uuid,uuid,uuid,jsonb) to service_role;
