begin;
insert into auth.users(id,is_anonymous) values
 ('15000000-0000-4000-8000-000000000001',false),
 ('15000000-0000-4000-8000-000000000002',false);
insert into public.projects(id,owner_id,title,planning_state,wizard_step,draft_request_id)
values ('35000000-0000-4000-8000-000000000001','15000000-0000-4000-8000-000000000001','MVP','draft',4,gen_random_uuid());
insert into public.project_members(project_id,owner_id,name,skills,availability_hours)
values
 ('35000000-0000-4000-8000-000000000001','15000000-0000-4000-8000-000000000001','Disponible',array['frontend']::public.skill[],40),
 ('35000000-0000-4000-8000-000000000001','15000000-0000-4000-8000-000000000001','No disponible',array['frontend']::public.skill[],0);
insert into public.workers(id, owner_id, name, skills)
values ('25000000-0000-4000-8000-000000000001','15000000-0000-4000-8000-000000000001','Existente',array['qa']::public.skill[]);
insert into public.project_members(project_id,owner_id,worker_id,name,skills,availability_hours)
values ('35000000-0000-4000-8000-000000000001','15000000-0000-4000-8000-000000000001','25000000-0000-4000-8000-000000000001','Existente',array['qa']::public.skill[],20);

do $$
declare
  owner constant uuid := '15000000-0000-4000-8000-000000000001';
  other_owner constant uuid := '15000000-0000-4000-8000-000000000002';
  project constant uuid := '35000000-0000-4000-8000-000000000001';
  lease jsonb; lease2 jsonb; expired jsonb; board jsonb;
  rev bigint;
  analysis constant jsonb := '{"title":"AI title","tasks":[{"ref":"a","title":"Layout","description":"Build","required_skills":["frontend"],"depends_on":[]},{"ref":"b","title":"Test","description":"Verify","required_skills":["frontend"],"depends_on":["a"]}]}';
begin
  assert not has_function_privilege('authenticated','public.begin_project_planning(uuid,uuid,bigint)','execute');
  assert not has_function_privilege('authenticated','public.finish_project_planning(uuid,uuid,uuid,jsonb)','execute');
  begin
    perform public.begin_project_planning(owner,project,1);
    raise exception 'missing designs accepted';
  exception when sqlstate 'IW422' then null; end;
  insert into public.project_designs(project_id,owner_id,position,original_name,content_type,byte_size,sha256,upload_state,confirmed_at)
  values(project,owner,0,'screen.png','image/png',100,repeat('a',64),'ready',now());
  begin
    perform public.begin_project_planning(other_owner,project,1);
    raise exception 'cross owner accepted';
  exception when sqlstate 'IW404' then null; end;
  lease := public.begin_project_planning(owner,project,1);
  rev := (lease#>>'{project,revision}')::bigint;
  begin
    perform public.begin_project_planning(owner,project,rev);
    raise exception 'duplicate generation accepted';
  exception when sqlstate 'IW409' then null; end;
  begin
    delete from public.workers where id='25000000-0000-4000-8000-000000000001';
    raise exception 'worker unlink accepted during active planning';
  exception when sqlstate 'IW409' then null; end;
  assert public.fail_project_planning(owner,project,(lease->>'token')::uuid);
  select revision into rev from public.projects where id=project;
  lease2 := public.begin_project_planning(owner,project,rev);
  assert not public.fail_project_planning(owner,project,(lease->>'token')::uuid);
  expired := lease2;
  update public.projects set planning_until=clock_timestamp()-interval '1 second' where id=project;
  select revision into rev from public.projects where id=project;
  lease2 := public.begin_project_planning(owner,project,rev);
  begin
    perform public.finish_project_planning(owner,project,(expired->>'token')::uuid,analysis);
    raise exception 'stale lease accepted';
  exception when sqlstate 'IW409' then null; end;
  begin
    perform public.finish_project_planning(owner,project,(lease2->>'token')::uuid,
      jsonb_set(analysis,'{tasks,1,depends_on}','["missing"]'));
    raise exception 'invalid plan accepted';
  exception when not_null_violation then null; end;
  assert (select count(*) from public.workers w where w.owner_id=owner)=1, 'worker rollback';
  assert (select count(*) from public.tasks where project_id=project)=0, 'task rollback';
  board := public.finish_project_planning(owner,project,(lease2->>'token')::uuid,analysis);
  assert board#>>'{project,title}'='MVP', 'title';
  assert board#>>'{project,planning_state}'='planned', 'state';
  assert jsonb_array_length(board->'tasks')=2, 'tasks count';
  assert (select count(*) from public.workers w where w.owner_id=owner)=3, 'workers count';
  assert (select count(*) from public.tasks t join public.workers w on w.id=t.assignee_id where t.project_id=project and w.name='Disponible')=2, 'assignment';
  assert (board#>>'{tasks,1,is_blocked}')::boolean, 'dependency';
  assert public.begin_project_planning(owner,project,1)->'board'=board, 'idempotency';
  assert not public.fail_project_planning(owner,project,(lease2->>'token')::uuid);
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','15000000-0000-4000-8000-000000000002',true);
do $$ begin
  assert not exists(select 1 from public.projects where id='35000000-0000-4000-8000-000000000001');
  assert not exists(select 1 from public.tasks where project_id='35000000-0000-4000-8000-000000000001');
end $$;
rollback;
