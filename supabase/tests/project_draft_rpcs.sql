-- Run against the isolated Supabase database as postgres.
-- The actual RPCs execute under the authenticated role with two distinct UUIDs.
begin;

create temp table draft_rpc_test_anchor(id integer);
create function pg_temp.expect_rpc_error(statement text, expected text, reason text default null, revision bigint default null)
returns void language plpgsql as $$
declare
  error_detail text;
begin
  execute statement;
  raise exception 'Expected SQLSTATE %: %', expected, statement;
exception when others then
  if sqlstate <> expected then raise; end if;
  if reason is not null then
    get stacked diagnostics error_detail = pg_exception_detail;
    assert error_detail::jsonb->>'reason' = reason;
    if revision is not null then
      assert (error_detail::jsonb->>'current_revision')::bigint = revision;
    end if;
  end if;
end;
$$;

insert into auth.users(id, is_anonymous) values
  ('13000000-0000-4000-8000-000000000001', true),
  ('13000000-0000-4000-8000-000000000002', true);
insert into public.workers(id, owner_id, name, skills) values
  ('23000000-0000-4000-8000-000000000001', '13000000-0000-4000-8000-000000000001', 'Ana', array['frontend']::public.skill[]),
  ('23000000-0000-4000-8000-000000000002', '13000000-0000-4000-8000-000000000001', 'Luis', array['backend']::public.skill[]),
  ('23000000-0000-4000-8000-000000000003', '13000000-0000-4000-8000-000000000002', 'Otro', array['qa']::public.skill[]);
insert into public.projects(id, owner_id, title)
values ('33000000-0000-4000-8000-000000000001', '13000000-0000-4000-8000-000000000001', 'Proyecto histórico');

set local role authenticated;
select set_config('request.jwt.claim.sub', '13000000-0000-4000-8000-000000000002', true);

do $$
declare
  draft jsonb;
begin
  draft := public.create_project_draft('43000000-0000-4000-8000-000000000001', 'Borrador B',
    null, null, 1, array['Vue'], '[
      {"id":"53000000-0000-4000-8000-000000000004","worker_id":"23000000-0000-4000-8000-000000000003","name":"Otro","skills":["qa"],"availability_hours":10}
    ]'::jsonb);
  assert draft #>> '{project,owner_id}' = '13000000-0000-4000-8000-000000000002';
  assert draft #>> '{project,revision}' = '1';
  assert public.get_project_draft((draft #>> '{project,id}')::uuid) = draft;
end;
$$;

select set_config('request.jwt.claim.sub', '13000000-0000-4000-8000-000000000001', true);

do $$
declare
  request_id constant uuid := '43000000-0000-4000-8000-000000000001';
  worker_a constant uuid := '23000000-0000-4000-8000-000000000001';
  worker_b constant uuid := '23000000-0000-4000-8000-000000000002';
  foreign_worker constant uuid := '23000000-0000-4000-8000-000000000003';
  member_a constant uuid := '53000000-0000-4000-8000-000000000001';
  member_b constant uuid := '53000000-0000-4000-8000-000000000002';
  member_new constant uuid := '53000000-0000-4000-8000-000000000003';
  foreign_member constant uuid := '53000000-0000-4000-8000-000000000004';
  empty_request constant uuid := '43000000-0000-4000-8000-000000000002';
  invalid_request constant uuid := '43000000-0000-4000-8000-000000000003';
  members jsonb;
  invalid_members jsonb;
  draft jsonb;
  saved jsonb;
  empty_draft jsonb;
  draft_id uuid;
  member_creation text;
  workers_before bigint;
begin
  select count(*) into workers_before from public.workers;
  members := jsonb_build_array(
    jsonb_build_object('id',member_a,'worker_id',worker_a,'name',' Ana proyecto ','skills',jsonb_build_array('frontend','qa'),'availability_hours',24),
    jsonb_build_object('id',member_b,'worker_id',worker_b,'name','Luis proyecto','skills',jsonb_build_array('backend'),'availability_hours',40),
    jsonb_build_object('id',member_new,'worker_id',null,'name','Pendiente','skills',jsonb_build_array('ui_ux'),'availability_hours',0)
  );

  draft := public.create_project_draft(request_id, ' Borrador A ', 'Descripción', 'Objetivo',
    2, array[' React ', 'Supabase'], members);
  draft_id := (draft #>> '{project,id}')::uuid;
  assert draft #>> '{project,title}' = 'Borrador A';
  assert draft #>> '{project,description}' = 'Descripción';
  assert draft #>> '{project,objective}' = 'Objetivo';
  assert draft #>> '{project,wizard_step}' = '2';
  assert draft #>> '{project,revision}' = '1';
  assert draft #>> '{project,planning_state}' = 'draft';
  assert draft->'technologies' = '["React","Supabase"]'::jsonb;
  assert jsonb_array_length(draft->'members') = 3 and draft->'designs' = '[]'::jsonb;
  assert (select count(*) from public.tasks where project_id = draft_id) = 0;
  assert (select count(*) from public.workers) = workers_before;
  assert public.get_project_draft(draft_id) = draft;
  assert public.create_project_draft(request_id, 'Título de un reintento') = draft;
  assert (select count(*) from public.projects where draft_request_id = request_id) = 1;
  assert (select count(*) from public.projects where planning_state = 'draft') = 1;
  assert (select count(*) from public.projects) = 2; -- includes the user's historical project
  perform pg_temp.expect_rpc_error('select public.get_project_draft(''33000000-0000-4000-8000-000000000001'')', 'IW404');

  select created_at::text into member_creation from public.project_members where id = member_a;
  -- Swap the registered workers, keep the project-member UUIDs, remove the third member.
  members := jsonb_build_array(
    jsonb_build_object('id',member_a,'worker_id',worker_b,'name','Luis nuevo','skills',jsonb_build_array('backend','qa'),'availability_hours',12),
    jsonb_build_object('id',member_b,'worker_id',worker_a,'name','Ana nuevo','skills',jsonb_build_array('frontend'),'availability_hours',168)
  );
  saved := public.update_project_draft(draft_id, 1, 'Editado', null, 'Nuevo objetivo', 4,
    array['react', 'TypeScript'], members);
  assert saved #>> '{project,revision}' = '2', 'cada guardado incrementa una sola revisión';
  assert saved #>> '{project,title}' = 'Editado';
  assert (saved #> '{project,description}') = 'null'::jsonb;
  assert saved->'technologies' = '["react","TypeScript"]'::jsonb;
  assert jsonb_array_length(saved->'members') = 2;
  assert (select worker_id = worker_b and name = 'Luis nuevo' and availability_hours = 12
          and created_at::text = member_creation from public.project_members where id = member_a);
  assert (select worker_id = worker_a and availability_hours = 168 from public.project_members where id = member_b);
  assert not exists (select 1 from public.project_members where id = member_new);
  assert (select skills from public.workers where id = worker_a) = array['frontend']::public.skill[];
  assert public.create_project_draft(request_id, 'Repetido después de editar') = saved;

  perform pg_temp.expect_rpc_error(format(
    'select public.update_project_draft(%L,1,%L,null,null,1,%L::text[],%L::jsonb)',
    draft_id, 'Obsoleto', '{}', '[]'), 'IW409', 'revision_conflict', 2);
  perform pg_temp.expect_rpc_error(format(
    'select public.delete_project_draft(%L,1)', draft_id), 'IW409', 'revision_conflict', 2);
  assert public.get_project_draft(draft_id) = saved;

  -- A conflicting member primary key fails after the parent/technology mutations.
  -- The entire RPC, including its revision increment, must roll back.
  invalid_members := jsonb_build_array(jsonb_build_object(
    'id',foreign_member,'worker_id',null,'name','Colisión','skills',jsonb_build_array('qa'),'availability_hours',10));
  perform pg_temp.expect_rpc_error(format(
    'select public.update_project_draft(%L,2,%L,%L,%L,1,%L::text[],%L::jsonb)',
    draft_id, 'No persistir', 'Mal', 'Mal', '{Rust}', invalid_members), 'IW422');
  assert public.get_project_draft(draft_id) = saved;

  invalid_members := jsonb_build_array(jsonb_build_object(
    'id',member_new,'worker_id',foreign_worker,'name','Ajeno','skills',jsonb_build_array('qa'),'availability_hours',10));
  perform pg_temp.expect_rpc_error(format(
    'select public.update_project_draft(%L,2,%L,null,null,1,%L::text[],%L::jsonb)',
    draft_id, 'No persistir', '{Vue}', invalid_members), 'IW422');
  assert public.get_project_draft(draft_id) = saved;

  -- Rejected creates must not reserve an idempotency key or leave a project.
  perform pg_temp.expect_rpc_error(format(
    'select public.create_project_draft(%L,%L,null,null,1,%L::text[],%L::jsonb)',
    invalid_request, 'Error', '{React}', invalid_members), 'IW422');
  assert not exists (select 1 from public.projects where draft_request_id = invalid_request);
  empty_draft := public.create_project_draft(invalid_request, 'Recuperado');
  assert empty_draft #>> '{project,revision}' = '1';
  assert empty_draft->'technologies' = '[]'::jsonb and empty_draft->'members' = '[]'::jsonb;
  perform public.delete_project_draft((empty_draft #>> '{project,id}')::uuid, 1);

  perform pg_temp.expect_rpc_error(format('select public.create_project_draft(%L,%L)', invalid_request, '   '), 'IW422');
  perform pg_temp.expect_rpc_error(format('select public.create_project_draft(%L,%L,%L)', invalid_request, 'Válido', repeat('x',2001)), 'IW422');
  perform pg_temp.expect_rpc_error(format('select public.create_project_draft(%L,%L,null,null,5)', invalid_request, 'Válido'), 'IW422');
  perform pg_temp.expect_rpc_error(format('select public.create_project_draft(%L,%L,null,null,1,%L::text[])', invalid_request, 'Válido', '{React,react}'), 'IW422');
  perform pg_temp.expect_rpc_error(format('select public.create_project_draft(%L,%L,null,null,1,null)', invalid_request, 'Válido'), 'IW422');
  perform pg_temp.expect_rpc_error(format('select public.create_project_draft(%L,%L,null,null,1,%L::text[],%L::jsonb)', invalid_request, 'Válido', '{}','{}'), 'IW422');
  perform pg_temp.expect_rpc_error('select public.create_project_draft(null,''Válido'')', 'IW422');

  invalid_members := jsonb_build_array(jsonb_build_object(
    'id',member_new,'name','Inválido','skills',jsonb_build_array('qa','qa'),'availability_hours',0));
  perform pg_temp.expect_rpc_error(format(
    'select public.update_project_draft(%L,2,%L,null,null,1,%L::text[],%L::jsonb)',
    draft_id, 'No persistir', '{}', invalid_members), 'IW422');
  invalid_members := jsonb_build_array(jsonb_build_object(
    'id',member_new,'name','Inválido','skills',jsonb_build_array('qa'),'availability_hours',169));
  perform pg_temp.expect_rpc_error(format(
    'select public.update_project_draft(%L,2,%L,null,null,1,%L::text[],%L::jsonb)',
    draft_id, 'No persistir', '{}', invalid_members), 'IW422');
  invalid_members := jsonb_build_array(jsonb_build_object(
    'id',member_new,'name','Inválido','skills',jsonb_build_array('qa'),'availability_hours',1.5));
  perform pg_temp.expect_rpc_error(format(
    'select public.update_project_draft(%L,2,%L,null,null,1,%L::text[],%L::jsonb)',
    draft_id, 'No persistir', '{}', invalid_members), 'IW422');
  invalid_members := jsonb_build_array(jsonb_build_object(
    'id',member_new,'name','Inválido','skills',jsonb_build_array('inventada'),'availability_hours',1));
  perform pg_temp.expect_rpc_error(format(
    'select public.update_project_draft(%L,2,%L,null,null,1,%L::text[],%L::jsonb)',
    draft_id, 'No persistir', '{}', invalid_members), 'IW422');
  perform pg_temp.expect_rpc_error(format(
    'select public.update_project_draft(%L,2,%L,null,null,1,%L::text[],%L::jsonb)',
    draft_id, 'No persistir', '{}', members || members), 'IW422');
  assert public.get_project_draft(draft_id) = saved;

  perform pg_temp.expect_rpc_error(format(
    'select public.create_project_draft(%L,%L,null,null,1,%L::text[],%L::jsonb)',
    empty_request, 'Temporal', '{React}', members->0), 'IW422');
  assert not exists (select 1 from public.projects where draft_request_id = empty_request);
end;
$$;

-- Keep a known draft for the safe-deletion test and verify cascades.
do $$
declare
  temporary jsonb;
  temporary_id uuid;
  result jsonb;
  original_workers bigint;
begin
  select count(*) into original_workers from public.workers;
  temporary := public.create_project_draft('43000000-0000-4000-8000-000000000002', 'Temporal',
    null, null, 1, array['React'], '[{"id":"53000000-0000-4000-8000-000000000005","worker_id":"23000000-0000-4000-8000-000000000001","name":"Ana","skills":["frontend"],"availability_hours":10}]');
  temporary_id := (temporary #>> '{project,id}')::uuid;
  result := public.delete_project_draft(temporary_id, 1);
  assert result->>'deleted' = 'true' and result->>'project_id' = temporary_id::text and result->>'revision' = '1';
  assert not exists (select 1 from public.project_technologies where project_id = temporary_id);
  assert not exists (select 1 from public.project_members where project_id = temporary_id);
  assert (select count(*) from public.workers) = original_workers;
  perform pg_temp.expect_rpc_error(format('select public.get_project_draft(%L)', temporary_id), 'IW404');
  perform pg_temp.expect_rpc_error(format('select public.delete_project_draft(%L,1)', temporary_id), 'IW404');
end;
$$;

-- The historical Team delete is another authorized writer of a draft relation.
do $$
declare
  worker uuid;
  draft jsonb;
  draft_id uuid;
  member_id constant uuid := '53000000-0000-4000-8000-000000000006';
begin
  insert into public.workers(name, skills)
    values ('Integrante temporal', array['qa']::public.skill[]) returning id into worker;
  draft := public.create_project_draft('43000000-0000-4000-8000-000000000004', 'Desvinculación',
    null, null, 1, '{}', jsonb_build_array(jsonb_build_object(
      'id',member_id,'worker_id',worker,'name','Perfil temporal','skills',jsonb_build_array('qa'),'availability_hours',20)));
  draft_id := (draft #>> '{project,id}')::uuid;
  delete from public.workers where id = worker;
  draft := public.get_project_draft(draft_id);
  assert draft #>> '{project,revision}' = '2';
  assert draft #> '{members,0,worker_id}' = 'null'::jsonb;
  assert draft #>> '{members,0,name}' = 'Perfil temporal';
  perform pg_temp.expect_rpc_error(format('select public.delete_project_draft(%L,1)', draft_id), 'IW409', 'revision_conflict', 2);
  perform public.delete_project_draft(draft_id, 2);
end;
$$;

-- Only a privileged fixture can create design metadata in this phase.
reset role;
insert into public.project_designs(project_id, owner_id, position, original_name, content_type, byte_size, sha256)
select id, owner_id, 0, 'pending.png','image/png',1,repeat('a',64)
from public.projects
where owner_id = '13000000-0000-4000-8000-000000000001'
  and draft_request_id = '43000000-0000-4000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', '13000000-0000-4000-8000-000000000001', true);
do $$
declare
  own_draft uuid;
  data jsonb;
begin
  select id into own_draft from public.projects where draft_request_id = '43000000-0000-4000-8000-000000000001';
  data := public.get_project_draft(own_draft);
  assert jsonb_array_length(data->'designs') = 1 and data #>> '{designs,0,upload_state}' = 'pending';
  perform pg_temp.expect_rpc_error(format('select public.delete_project_draft(%L,2)', own_draft), 'IW409', 'designs_associated', 2);
  assert public.get_project_draft(own_draft) = data;
end;
$$;

reset role;
do $$
declare
  a uuid;
  b uuid;
begin
  select id into a from public.projects where owner_id='13000000-0000-4000-8000-000000000001'
    and draft_request_id='43000000-0000-4000-8000-000000000001';
  select id into b from public.projects where owner_id='13000000-0000-4000-8000-000000000002'
    and draft_request_id='43000000-0000-4000-8000-000000000001';
  assert a <> b;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','13000000-0000-4000-8000-000000000002',true);
  assert (select count(*) from public.projects where planning_state='draft') = 1;
  assert not exists (select 1 from public.projects where id=a);
  perform pg_temp.expect_rpc_error(format('select public.get_project_draft(%L)',a),'IW404');
  perform pg_temp.expect_rpc_error(format('select public.update_project_draft(%L,2,%L,null,null,1,%L::text[],%L::jsonb)',a,'Ajeno','{}','[]'),'IW404');
  perform pg_temp.expect_rpc_error(format('select public.delete_project_draft(%L,2)',a),'IW404');
  perform set_config('request.jwt.claim.sub','',true);
  perform pg_temp.expect_rpc_error(format('select public.get_project_draft(%L)',b),'IW401');
  perform pg_temp.expect_rpc_error('select public.create_project_draft(''43000000-0000-4000-8000-000000000009'',''No sesión'')','IW401');
  perform pg_temp.expect_rpc_error(format('select public.update_project_draft(%L,1,%L,null,null,1,%L::text[],%L::jsonb)',b,'No sesión','{}','[]'),'IW401');
  perform pg_temp.expect_rpc_error(format('select public.delete_project_draft(%L,1)',b),'IW401');
  reset role;
end;
$$;

do $$
begin
  assert not has_function_privilege('anon','public.create_project_draft(uuid,text,text,text,integer,text[],jsonb)','EXECUTE');
  assert not has_function_privilege('anon','public.get_project_draft(uuid)','EXECUTE');
  assert not has_function_privilege('service_role','public.delete_project_draft(uuid,bigint)','EXECUTE');
  assert not has_function_privilege('authenticated','inwu_private.save_draft_relations(uuid,uuid,text[],jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','inwu_private.lock_project_draft(uuid,uuid,bigint)','EXECUTE');
  assert not has_function_privilege('authenticated','inwu_private.bump_draft_after_worker_unlink()','EXECUTE');
  assert not (select prosecdef from pg_proc where oid='public.get_project_draft(uuid)'::regprocedure);
  assert (select count(*) from pg_proc where oid in (
    'public.create_project_draft(uuid,text,text,text,integer,text[],jsonb)'::regprocedure,
    'public.update_project_draft(uuid,bigint,text,text,text,integer,text[],jsonb)'::regprocedure,
    'public.delete_project_draft(uuid,bigint)'::regprocedure
  ) and prosecdef and proconfig @> array['search_path=""']) = 3;
  assert (select prosecdef and proconfig @> array['search_path=""']
          from pg_proc where oid='inwu_private.bump_draft_after_worker_unlink()'::regprocedure);
end;
$$;

rollback;
