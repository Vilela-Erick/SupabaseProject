-- Run as postgres in the isolated Supabase database. All fixtures roll back.
begin;

create temp table persistence_test_anchor (id integer);

create function pg_temp.expect_state(statement text, expected text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Expected SQLSTATE % for: %', expected, statement;
exception when others then
  if sqlstate <> expected then
    raise;
  end if;
end;
$$;

insert into auth.users (id, is_anonymous) values
  ('11000000-0000-4000-8000-000000000001', true),
  ('11000000-0000-4000-8000-000000000002', true);

insert into public.workers (id, owner_id, name, skills) values
  ('21000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', 'Trabajador A', array['frontend']::public.skill[]),
  ('21000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000002', 'Trabajador B', array['backend']::public.skill[]);

insert into public.projects (id, owner_id, title) values
  ('31000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', repeat('L', 101));

insert into public.projects (id, owner_id, title, description, objective, planning_state, wizard_step, draft_request_id) values
  ('31000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000001', 'Borrador A', 'Descripción A', 'Objetivo A', 'draft', 2, '41000000-0000-4000-8000-000000000001'),
  ('31000000-0000-4000-8000-000000000003', '11000000-0000-4000-8000-000000000001', 'Segundo A', null, null, 'draft', 1, null),
  ('31000000-0000-4000-8000-000000000004', '11000000-0000-4000-8000-000000000002', 'Borrador B', 'Descripción B', null, 'draft', 1, '41000000-0000-4000-8000-000000000001');

do $$
declare
  owner_a constant uuid := '11000000-0000-4000-8000-000000000001';
  owner_b constant uuid := '11000000-0000-4000-8000-000000000002';
  draft constant uuid := '31000000-0000-4000-8000-000000000002';
  project_b constant uuid := '31000000-0000-4000-8000-000000000004';
  worker_a constant uuid := '21000000-0000-4000-8000-000000000001';
  worker_b constant uuid := '21000000-0000-4000-8000-000000000002';
  design_id constant uuid := '51000000-0000-4000-8000-000000000001';
  request_id constant uuid := '61000000-0000-4000-8000-000000000001';
  digest constant text := repeat('a', 64);
  former_update timestamptz;
  changed integer;
  current_revision bigint;
  path text;
  idx integer;
begin
  assert (select planning_state = 'planned' and revision = 1
          and updated_at = created_at and description is null and objective is null
          from public.projects where id = '31000000-0000-4000-8000-000000000001');
  assert (select planning_state = 'draft' and wizard_step = 2 and revision = 1
          and description = 'Descripción A' and objective = 'Objetivo A'
          from public.projects where id = draft);
  assert (select count(*) from public.tasks where project_id = draft) = 0;

  select updated_at into former_update from public.projects where id = draft;
  update public.projects set title = 'Borrador A editado'
    where id = draft and revision = 1 returning revision into current_revision;
  assert current_revision = 2;
  assert (select updated_at >= former_update from public.projects where id = draft);
  update public.projects set title = 'Versión obsoleta' where id = draft and revision = 1;
  get diagnostics changed = row_count;
  assert changed = 0, 'una revisión obsoleta no debe sobrescribir';

  perform pg_temp.expect_state(format(
    'update public.projects set planning_state = %L where id = %L', 'invalid', draft), '23514');
  perform pg_temp.expect_state(format(
    'update public.projects set title = %L where id = %L', repeat('a', 101), draft), '23514');
  perform pg_temp.expect_state(format(
    'update public.projects set description = %L where id = %L', repeat('a', 2001), draft), '23514');
  perform pg_temp.expect_state(format(
    'update public.projects set objective = %L where id = %L', repeat('a', 2001), draft), '23514');
  perform pg_temp.expect_state(format(
    'update public.projects set wizard_step = 5 where id = %L', draft), '23514');
  perform pg_temp.expect_state(format(
    'insert into public.projects (owner_id, title, planning_state, is_example) values (%L, %L, %L, true)',
    owner_a, 'Ejemplo borrador', 'draft'), '23514');
  perform pg_temp.expect_state(format(
    'insert into public.projects (owner_id, title, draft_request_id) values (%L, %L, %L)',
    owner_a, 'Otra solicitud', '41000000-0000-4000-8000-000000000001'), '23505');

  insert into public.project_technologies(project_id, owner_id, name)
    values (draft, owner_a, 'React'), (draft, owner_a, 'Supabase'), (project_b, owner_b, 'React');
  perform pg_temp.expect_state(format(
    'insert into public.project_technologies(project_id, owner_id, name) values (%L, %L, %L)',
    draft, owner_a, 'react'), '23505');
  perform pg_temp.expect_state(format(
    'insert into public.project_technologies(project_id, owner_id, name) values (%L, %L, %L)',
    draft, owner_a, ' React '), '23514');
  perform pg_temp.expect_state(format(
    'insert into public.project_technologies(project_id, owner_id, name) values (%L, %L, %L)',
    draft, owner_a, repeat('t', 51)), '23514');
  perform pg_temp.expect_state(format(
    'insert into public.project_technologies(project_id, owner_id, name) values (%L, %L, %L)',
    draft, owner_b, 'Vue'), '23503');

  insert into public.project_designs(id, project_id, owner_id, upload_request_id, position, original_name, content_type, byte_size, sha256)
    values (design_id, draft, owner_a, request_id, 0, 'diseño.png', 'image/png', 5242880, digest)
    returning object_path into path;
  assert path = owner_a::text || '/' || draft::text || '/' || design_id::text || '.png';

  insert into public.project_designs(project_id, owner_id, position, original_name, content_type, byte_size, sha256, upload_state, confirmed_at)
    values (draft, owner_a, 1, 'ready.jpg', 'image/jpeg', 100, digest, 'ready', now()),
           (draft, owner_a, 2, 'deleting.webp', 'image/webp', 100, digest, 'deleting', null);
  for idx in 3..4 loop
    insert into public.project_designs(project_id, owner_id, position, original_name, content_type, byte_size, sha256)
      values (draft, owner_a, idx, 'pending.png', 'image/png', 100, digest);
  end loop;
  assert (select count(*) from public.project_designs where project_id = draft and upload_state <> 'deleted') = 5;
  insert into public.project_designs(project_id, owner_id, position, original_name, content_type, byte_size, sha256)
    values (project_b, owner_b, 0, 'otro.webp', 'image/webp', 10, digest);

  perform pg_temp.expect_state(format(
    'insert into public.project_designs(project_id,owner_id,position,original_name,content_type,byte_size,sha256) values (%L,%L,5,%L,%L,1,%L)',
    draft, owner_a, 'sexto.png', 'image/png', digest), '23514');
  perform pg_temp.expect_state(format(
    'insert into public.project_designs(project_id,owner_id,position,original_name,content_type,byte_size,sha256) values (%L,%L,2,%L,%L,1,%L)',
    draft, owner_a, 'ocupado.png', 'image/png', digest), '23505');
  perform pg_temp.expect_state(format(
    'insert into public.project_designs(project_id,owner_id,position,original_name,content_type,byte_size,sha256) values (%L,%L,1,%L,%L,1,%L)',
    project_b, owner_a, 'ajeno.png', 'image/png', digest), '23503');
  perform pg_temp.expect_state(format('update public.project_designs set byte_size=0 where id=%L', design_id), '23514');
  perform pg_temp.expect_state(format('update public.project_designs set byte_size=5242881 where id=%L', design_id), '23514');
  perform pg_temp.expect_state(format('update public.project_designs set content_type=%L where id=%L', 'image/svg+xml', design_id), '23514');
  perform pg_temp.expect_state(format('update public.project_designs set sha256=%L where id=%L', 'bad-hash', design_id), '23514');
  perform pg_temp.expect_state(format('update public.project_designs set original_name=%L where id=%L', '   ', design_id), '23514');
  perform pg_temp.expect_state(format('update public.project_designs set object_path=%L where id=%L', 'forged/key', design_id), '428C9');
  perform pg_temp.expect_state(format('update public.project_designs set upload_state=%L where id=%L', 'ready', design_id), '23514');
  perform pg_temp.expect_state(format('update public.project_designs set confirmed_at=now() where id=%L', design_id), '23514');
  perform pg_temp.expect_state(format('update public.project_designs set upload_state=%L where id=%L', 'deleted', design_id), '23514');
  perform pg_temp.expect_state(format('delete from public.projects where id=%L', draft), '23503');

  update public.project_designs set upload_state = 'deleted', deleted_at = now() where id = design_id;
  perform pg_temp.expect_state(format(
    'insert into public.project_designs(project_id,owner_id,upload_request_id,position,original_name,content_type,byte_size,sha256) values (%L,%L,%L,0,%L,%L,1,%L)',
    draft, owner_a, request_id, 'retry.png', 'image/png', digest), '23505');
  insert into public.project_designs(project_id, owner_id, position, original_name, content_type, byte_size, sha256)
    values (draft, owner_a, 0, 'reemplazo.png', 'image/png', 100, digest);
  assert (select count(*) from public.project_designs where project_id = draft and upload_state <> 'deleted') = 5;
  assert (select count(*) from public.project_designs where project_id = draft and upload_state = 'deleted') = 1;

  insert into public.project_members(project_id, owner_id, worker_id, name, skills, availability_hours) values
    (draft, owner_a, worker_a, 'Perfil de proyecto A', array['frontend', 'qa']::public.skill[], 24),
    ('31000000-0000-4000-8000-000000000003', owner_a, worker_a, 'Perfil de segundo A', array['frontend']::public.skill[], 10),
    (draft, owner_a, null, 'Nuevo integrante 1', array['qa']::public.skill[], 0),
    (draft, owner_a, null, 'Nuevo integrante 2', array['devops']::public.skill[], 168),
    (project_b, owner_b, worker_b, 'Perfil B', array['backend']::public.skill[], 40);
  assert (select skills from public.workers where id = worker_a) = array['frontend']::public.skill[];
  assert (select count(*) from public.project_members where worker_id = worker_a) = 2;
  perform pg_temp.expect_state(format(
    'insert into public.project_members(project_id,owner_id,worker_id,name,skills,availability_hours) values (%L,%L,%L,%L,array[%L]::public.skill[],40)',
    draft, owner_a, worker_a, 'Duplicado', 'qa'), '23505');
  perform pg_temp.expect_state(format(
    'insert into public.project_members(project_id,owner_id,worker_id,name,skills,availability_hours) values (%L,%L,%L,%L,array[%L]::public.skill[],40)',
    draft, owner_a, worker_b, 'Ajeno', 'qa'), '23503');
  perform pg_temp.expect_state(format(
    'insert into public.project_members(project_id,owner_id,name,skills,availability_hours) values (%L,%L,%L,array[%L]::public.skill[],40)',
    draft, owner_b, 'Ajeno', 'qa'), '23503');
  perform pg_temp.expect_state(format(
    'update public.project_members set availability_hours=169 where project_id=%L', draft), '23514');
  perform pg_temp.expect_state(format(
    'update public.project_members set availability_hours=-1 where project_id=%L', draft), '23514');
  perform pg_temp.expect_state(format(
    'update public.project_members set skills=array[]::public.skill[] where project_id=%L', draft), '23514');
  perform pg_temp.expect_state(format(
    'update public.project_members set skills=array[%L,%L]::public.skill[] where project_id=%L', 'qa', 'qa', draft), '23514');
  perform pg_temp.expect_state(format(
    'update public.project_members set name=%L where project_id=%L', ' ', draft), '23514');

end;
$$;

-- Authenticated anonymous sessions still use their own auth.uid() as owner.
set local role authenticated;
select set_config('request.jwt.claim.sub', '11000000-0000-4000-8000-000000000001', true);

do $$
declare
  table_name text;
  owner_a constant uuid := '11000000-0000-4000-8000-000000000001';
  owner_b constant uuid := '11000000-0000-4000-8000-000000000002';
  visible integer;
begin
  assert (select count(*) from public.projects) = 3;
  assert (select count(*) from public.project_technologies) = 2;
  assert (select count(*) from public.project_designs) = 6;
  assert (select count(*) from public.project_members) = 4;
  -- The original Team operation deletes a worker as authenticated, not as postgres.
  delete from public.workers where id = '21000000-0000-4000-8000-000000000001';
  assert (select count(*) from public.project_members where owner_id = owner_a and worker_id is null) = 4;
  assert (select name = 'Perfil de proyecto A' and availability_hours = 24
          and skills = array['frontend', 'qa']::public.skill[]
          from public.project_members
          where project_id = '31000000-0000-4000-8000-000000000002' and name = 'Perfil de proyecto A');
  foreach table_name in array array['projects', 'project_technologies', 'project_designs', 'project_members'] loop
    execute format('select count(*) from public.%I where owner_id = %L', table_name, owner_b) into visible;
    assert visible = 0, 'el usuario A no puede leer recursos de B';
    perform pg_temp.expect_state(format('update public.%I set owner_id=%L where owner_id=%L', table_name, owner_a, owner_b), '42501');
    perform pg_temp.expect_state(format('delete from public.%I where owner_id=%L', table_name, owner_b), '42501');
    assert not has_table_privilege('authenticated', 'public.' || table_name, 'INSERT');
    assert not has_table_privilege('authenticated', 'public.' || table_name, 'UPDATE');
    assert not has_table_privilege('authenticated', 'public.' || table_name, 'DELETE');
  end loop;
end;
$$;

select set_config('request.jwt.claim.sub', '11000000-0000-4000-8000-000000000002', true);

do $$
declare
  demo jsonb;
begin
  assert (select count(*) from public.projects) = 1;
  assert (select count(*) from public.project_technologies) = 1;
  assert (select count(*) from public.project_designs) = 1;
  assert (select count(*) from public.project_members) = 1;
  assert not exists (select 1 from public.projects where owner_id = '11000000-0000-4000-8000-000000000001');
  assert not exists (select 1 from public.project_technologies where owner_id = '11000000-0000-4000-8000-000000000001');
  assert not exists (select 1 from public.project_designs where owner_id = '11000000-0000-4000-8000-000000000001');
  assert not exists (select 1 from public.project_members where owner_id = '11000000-0000-4000-8000-000000000001');

  demo := public.create_example_project();
  assert demo #>> '{project,planning_state}' = 'planned';
  assert (demo #>> '{project,is_example}')::boolean;
  assert jsonb_array_length(demo->'tasks') > 0;
  assert public.create_example_project() = demo, 'la demo anterior debe reabrirse sin alterar el proyecto';
end;
$$;

reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  table_name text;
begin
  foreach table_name in array array['projects', 'project_technologies', 'project_designs', 'project_members'] loop
    perform pg_temp.expect_state(format('select * from public.%I', table_name), '42501');
  end loop;
end;
$$;

reset role;
do $$
begin
  assert not has_table_privilege('service_role', 'public.project_technologies', 'INSERT');
  assert not has_table_privilege('service_role', 'public.project_designs', 'INSERT');
  assert not has_table_privilege('service_role', 'public.project_members', 'INSERT');
  assert not has_function_privilege('authenticated', 'inwu_private.bump_project_revision()', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'inwu_private.touch_project_relation()', 'EXECUTE');
end;
$$;

rollback;
