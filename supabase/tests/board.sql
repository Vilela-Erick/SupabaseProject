-- Run as postgres after applying both migrations. All fixtures roll back.
begin;

insert into auth.users (id) values
  ('10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002');

insert into public.workers (id, owner_id, name, skills) values
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'B', array['frontend']::public.skill[]),
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'A', array['frontend','backend']::public.skill[]),
  ('20000000-0000-4000-8000-000000000000', '10000000-0000-4000-8000-000000000002', 'Otro', array['frontend','backend','qa']::public.skill[]);

do $$
declare
  v_owner constant uuid := '10000000-0000-4000-8000-000000000001';
  a constant uuid := '20000000-0000-4000-8000-000000000001';
  b constant uuid := '20000000-0000-4000-8000-000000000002';
  board jsonb;
  initial jsonb;
  first_task uuid;
  blocked_task uuid;
  project_id uuid;
begin
  set local role service_role;
  board := public.create_interface_plan(v_owner, '{
    "title":"Demo", "tasks":[
      {"ref":"a","title":"A","description":"A","required_skills":["frontend"],"depends_on":[]},
      {"ref":"b","title":"B","description":"B","required_skills":["frontend"],"depends_on":["a"]},
      {"ref":"c","title":"C","description":"C","required_skills":["frontend","backend"],"depends_on":["b","a"]},
      {"ref":"d","title":"D","description":"D","required_skills":["qa"],"depends_on":[]}
    ]
  }'::jsonb);
  initial := board;
  project_id := (board #>> '{project,id}')::uuid;
  first_task := (board #>> '{tasks,0,id}')::uuid;
  blocked_task := (board #>> '{tasks,1,id}')::uuid;
  assert jsonb_array_length(board->'tasks') = 4;
  assert (board #>> '{tasks,0,position}')::integer = 0;
  assert (board #>> '{tasks,0,assignee_id}')::uuid = a, 'ties use ascending UUID';
  assert (board #>> '{tasks,1,assignee_id}')::uuid = b, 'new assignments add to load';
  assert (board #>> '{tasks,2,assignee_id}')::uuid = a, 'skill overlap wins over load';
  assert board #> '{tasks,3,assignee_id}' = 'null'::jsonb, 'no eligible worker';
  assert board #> '{tasks,0,dependency_ids}' = '[]'::jsonb;
  assert board #> '{tasks,1,is_blocked}' = 'true'::jsonb;
  assert board #> '{tasks,2,dependency_ids}' = jsonb_build_array(first_task, blocked_task);

  begin
    perform public.create_interface_plan(v_owner, '{
      "title":"Invalid", "tasks":[
        {"ref":"x","title":"X","description":"X","required_skills":["frontend"],"depends_on":["missing"]}
      ]
    }'::jsonb);
    raise exception 'A plan with a missing prerequisite was accepted';
  exception when not_null_violation then null;
  end;
  reset role;
  assert not exists (select 1 from public.projects p where p.owner_id = v_owner and p.title = 'Invalid');

  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  set local role authenticated;
  assert public.get_project_board(project_id) = initial;
  assert (select count(*) from public.workers) = 2;
  insert into public.workers (name, skills) values (E' \tPrueba\n', array['devops']::public.skill[]);
  assert exists (select 1 from public.workers where name = 'Prueba');
  begin
    insert into public.workers (name, skills) values ('Duplicado', array['qa','qa']::public.skill[]);
    raise exception 'Duplicate skills were accepted';
  exception when check_violation then null;
  end;
  begin
    update public.tasks set status = 'done' where id = blocked_task;
    raise exception 'Direct update was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.create_interface_plan(v_owner, '{}'::jsonb);
    raise exception 'Client created a plan directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_task_status(blocked_task, 'in_progress');
    raise exception 'Blocked task started';
  exception when sqlstate 'IW409' then null;
  end;
  begin
    perform public.set_task_status(blocked_task, 'done');
    raise exception 'Blocked task completed';
  exception when sqlstate 'IW409' then null;
  end;
  begin
    perform public.set_task_status(first_task, 'unknown');
    raise exception 'Invalid status accepted';
  exception when sqlstate 'IW422' then null;
  end;
  begin
    perform public.set_task_status(first_task, 'done');
    raise exception 'todo jumped to done';
  exception when sqlstate 'IW422' then null;
  end;
  perform public.set_task_status(first_task, 'in_progress');
  perform public.set_task_status(first_task, 'todo');
  perform public.set_task_status(first_task, 'in_progress');
  board := public.set_task_status(first_task, 'done');
  assert board #> '{tasks,1,is_blocked}' = 'false'::jsonb;
  assert board #> '{tasks,2,is_blocked}' = 'true'::jsonb;
  assert public.set_task_status(first_task, 'done') = board;
  begin
    perform public.set_task_status(first_task, 'in_progress');
    raise exception 'A completed task reopened';
  exception when sqlstate 'IW422' then null;
  end;

  perform set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
  assert (select count(*) from public.workers) = 1;
  assert not exists (select 1 from public.projects);
  assert not exists (select 1 from public.tasks);
  assert not exists (select 1 from public.task_dependencies);
  begin
    perform public.get_project_board(project_id);
    raise exception 'Foreign board was returned';
  exception when sqlstate 'IW404' then null;
  end;
  begin
    perform public.set_task_status(first_task, 'done');
    raise exception 'Foreign task accepted';
  exception when sqlstate 'IW404' then null;
  end;
  reset role;

  set local role service_role;
  board := public.create_interface_plan(v_owner, '{
    "title":"Second plan", "tasks":[
      {"ref":"a","title":"A","description":"A","required_skills":["frontend"],"depends_on":[]}
    ]
  }'::jsonb);
  assert (board #>> '{tasks,0,assignee_id}')::uuid = a, 'done excluded, blocked work included';
  reset role;

  assert (select count(*) from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename in ('workers', 'projects', 'tasks', 'task_dependencies')) = 4;
  assert exists (select 1 from storage.buckets
    where id = 'inwu-images' and not public and file_size_limit = 5242880);
end;
$$;

rollback;
