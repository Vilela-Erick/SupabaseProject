# InWU 2.0 — Pruebas automatizadas de los bloques 4.1 a 4.4

**Rama de Git** — `feat/project-persistence`

Documento de estudio técnico basado en los archivos existentes del repositorio. Incluye las suites de persistencia y las pruebas de regresión ejecutadas durante estos bloques. Las suites que cubren varias categorías se reproducen una sola vez.

## Entorno y ejecución

Las pruebas de SQL, concurrencia y HTTP requieren el stack Supabase local de WSL con las migraciones vigentes disponibles. La API local usa el puerto 54321 y PostgreSQL el 54322. Las pruebas SQL se ejecutan como postgres dentro de supabase_db_inwu y usan rollback. Las suites HTTP crean sesiones anónimas y objetos de prueba; sus ejecutores obtienen las credenciales locales en memoria y restringen la URL a localhost. La suite concurrente crea y limpia sus propios registros temporales.

Para los comandos marcados como WSL, abrir Ubuntu desde la raíz del repositorio en PowerShell:

```powershell
wsl.exe -d Ubuntu --cd /mnt/c/Users/LENOVO/Downloads/SupabaseProject
```

Comprobación del entorno en WSL:

```bash
test ! -f supabase/.temp/project-ref && ~/.local/bin/supabase migration list --local
```

Ejecutar los comandos de validación exclusivamente contra la instancia aislada. Para los scripts que se indican en PowerShell, usar la raíz del repositorio en Windows. Los comandos se documentan para futuras ejecuciones.

## Índice de cobertura

| Grupo | Archivos principales | Bloques |
| --- | --- | --- |
| Esquema | project_persistence.sql; board.sql (regresión) | 4.1 |
| Seguridad | project_persistence.sql; project_draft_rpcs.sql; project_draft_api.test.mjs; project_design_storage.sql; project_design_api.test.mjs | 4.1–4.4 |
| RPC | project_draft_rpcs.sql; project_draft_api.test.mjs | 4.2–4.3 |
| Concurrencia | project_persistence_concurrency.sh; las suites HTTP de borradores y diseños | 4.1–4.4 |
| Storage | project_design_storage.sql; project_design_api.test.mjs | 4.4 |
| Edge Functions | project_design_api.test.mjs; analysis.test.ts (regresión) | 4.4 |
| Asistente (regresión) | projectDraft.test.ts | 4.1–4.4 |

## 1. Esquema

### Integridad del esquema de persistencia (4.1) — `project_persistence.sql`

Ruta relativa: `supabase/tests/project_persistence.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\tests\project_persistence.sql`

**Comportamiento verificado**

- Compatibilidad con proyectos planificados, revisión inicial, borradores sin tareas y actualización de fechas.
- Restricciones de título, descripción, objetivo, paso del asistente, estados y clave de solicitud.
- Unicidad de tecnologías sin distinguir mayúsculas, claves foráneas compuestas y pertenencia al propietario.
- Posiciones 0–4, máximo de cinco diseños activos, ruta generada, formatos, tamaño, digest SHA-256 y estados con marcas temporales coherentes.
- Liberación de la posición al eliminar lógicamente un diseño, conservación de su clave de solicitud y bloqueo de la eliminación de un proyecto con diseños.
- Reutilización de trabajadores en varios proyectos, integrantes nuevos, habilidades y disponibilidad; preservación del perfil al desvincular un trabajador.
- Aislamiento de dos propietarios, permisos de tabla y de funciones auxiliares, acceso sin sesión y compatibilidad de la demo.

**Comando de ejecución**

```bash
test ! -f supabase/.temp/project-ref && docker exec -i supabase_db_inwu psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/project_persistence.sql
```

**Código fuente completo**

```sql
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
```

### Regresión del esquema y Kanban — `board.sql`

Ruta relativa: `supabase/tests/board.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\tests\board.sql`

**Comportamiento verificado**

- Creación y recuperación del tablero, orden de tareas, asignación determinista por habilidades y carga de trabajo.
- Dependencias, estados bloqueados, desbloqueos y transiciones válidas e inválidas.
- Reversión de proyectos inválidos, separación de propietarios, trabajadores, tareas y dependencias.
- Publicación Realtime y existencia del bucket histórico de imágenes.

**Comando de ejecución**

```bash
test ! -f supabase/.temp/project-ref && docker exec -i supabase_db_inwu psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/board.sql
```

**Código fuente completo**

```sql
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
```

## 2. Seguridad

La seguridad se prueba de forma transversal. Los siguientes archivos aparecen íntegros en sus secciones principales.

| Archivo | Aislamiento y permisos comprobados |
| --- | --- |
| project_persistence.sql | RLS de lectura por propietario, claves foráneas compuestas y restricciones de escritura directa, roles anon, authenticated y service_role. |
| project_draft_rpcs.sql | RPC restringidas, comprobación de propietarios, trabajadores ajenos, control de revisiones y funciones SECURITY DEFINER con search_path seguro. |
| project_draft_api.test.mjs | Dos sesiones reales de Auth, acceso ajeno rechazado, lectura sin sesión rechazada, actualizaciones directas denegadas y rollback. |
| project_design_storage.sql | Privilegios de las RPC de archivos, propietario ajeno, lease inválido y confirmación de objetos inexistentes. |
| project_design_api.test.mjs | Rutas canónicas, rechazo de escrituras directas, confirmación previa a descarga, aislamiento entre usuarios y denegación de URLs firmadas desde el cliente. |

Comandos: ejecutar las tres suites SQL y los dos ejecutores HTTP indicados en las secciones 1, 3, 5 y 6.

## 3. RPC y persistencia de borradores

### Contratos SQL y transacciones (4.2 y 4.3) — `project_draft_rpcs.sql`

Ruta relativa: `supabase/tests/project_draft_rpcs.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\tests\project_draft_rpcs.sql`

**Comportamiento verificado**

- Creación y recuperación completa del borrador, tecnologías, miembros, estados y revisión.
- Idempotencia de creación por propietario, incluso después de actualizar el proyecto.
- Guardado atómico, sincronización de relaciones, intercambio de trabajadores y actualización de la revisión exactamente una vez.
- Rollback si existe una colisión de identificador, una asociación ajena o datos inválidos; reutilización de una clave de creación fallida.
- Conflictos de revisión IW409, validación IW422, acceso ajeno y eliminación segura con cascadas.
- Desvinculación al borrar trabajadores, conservación del perfil del proyecto y revisión incremental.
- Lectura de diseños pendientes y bloqueo de la eliminación directa si existe metadata de diseños.
- Permisos explícitos y configuración de seguridad de las funciones.

**Comando de ejecución**

```bash
test ! -f supabase/.temp/project-ref && docker exec -i supabase_db_inwu psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/project_draft_rpcs.sql
```

**Código fuente completo**

```sql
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
```

### Integración real de Auth y PostgREST (4.2 y 4.3) — `project_draft_api.test.mjs`

Ruta relativa: `supabase/tests/project_draft_api.test.mjs`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\tests\project_draft_api.test.mjs`

**Comportamiento verificado**

- Dos usuarios anónimos independientes, reutilización de trabajadores y lectura de borradores propios.
- Creaciones simultáneas con la misma clave idempotente y uso de esa clave por propietarios diferentes.
- Dos guardados simultáneos con la misma revisión: uno tiene éxito y el otro devuelve IW409.
- Rechazo de operaciones sobre un borrador ajeno y de asociaciones con trabajadores ajenos.
- Rollback, recuperación de los datos guardados, eliminación válida y persistencia de la identidad del trabajador.
- Limpieza de cuentas temporales mediante Auth Admin local.

**Comando de ejecución**

```powershell
& .\supabase\tests\run_project_draft_api.ps1
```

**Código fuente completo**

```javascript
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'

const url = process.env.INWU_LOCAL_TEST_URL
const publicKey = process.env.INWU_LOCAL_TEST_PUBLISHABLE_KEY
const serviceKey = process.env.INWU_LOCAL_TEST_SERVICE_KEY
const authOptions = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }

function dataOf(result, label) {
  assert.equal(result.error?.code ?? null, null, label)
  return result.data
}

function conflict(result, revision, reason = 'revision_conflict') {
  assert.equal(result.error?.code, 'IW409')
  assert.deepEqual(JSON.parse(result.error.details), { reason, current_revision: revision })
}

test('local Auth and PostgREST: concurrent draft creation/save, isolation and safe deletion', { timeout: 90000 }, async () => {
  assert.ok(url === 'http://127.0.0.1:54321' || url === 'http://localhost:54321',
    'Only the isolated local Supabase URL is accepted.')
  assert.ok(publicKey && serviceKey, 'Local test credentials are required.')

  const a = createClient(url, publicKey, authOptions)
  const b = createClient(url, publicKey, authOptions)
  const unauthenticated = createClient(url, publicKey, authOptions)
  const admin = createClient(url, serviceKey, authOptions)
  const users = []
  try {
    for (const client of [a, b]) {
      const account = dataOf(await client.auth.signInAnonymously(), 'anonymous sign-in')
      assert.ok(account.user?.id)
      users.push(account.user.id)
    }
    assert.notEqual(users[0], users[1])

    const workers = dataOf(await a.from('workers').select('id,name,skills').limit(1), 'list own workers')
    assert.equal(workers.length, 1)
    const worker = workers[0]
    const key = randomUUID()
    const members = [{ id: randomUUID(), worker_id: worker.id, name: worker.name, skills: worker.skills, availability_hours: 24 }]
    const create = {
      p_request_id: key, p_title: 'RPC HTTP test', p_description: 'Contexto',
      p_objective: 'Objetivo', p_wizard_step: 2, p_technologies: ['React'], p_members: members,
    }
    const simultaneousCreates = await Promise.all([
      a.rpc('create_project_draft', create),
      a.rpc('create_project_draft', create),
    ])
    const draft = dataOf(simultaneousCreates[0], 'create one draft')
    assert.deepEqual(dataOf(simultaneousCreates[1], 'idempotent create'), draft)
    assert.equal(draft.project.revision, 1)
    assert.equal(draft.project.owner_id, users[0])
    assert.deepEqual(draft.technologies, ['React'])
    const id = draft.project.id
    const ownList = dataOf(await a.from('projects').select('id,revision').eq('planning_state', 'draft'), 'list drafts')
    assert.deepEqual(ownList, [{ id, revision: 1 }])
    const foreignDraft = dataOf(await b.rpc('create_project_draft', { p_request_id: key, p_title: 'Otro usuario' }), 'same key, different owner')
    assert.notEqual(foreignDraft.project.id, id)
    assert.equal(foreignDraft.project.owner_id, users[1])
    assert.deepEqual(dataOf(await b.from('projects').select('id').eq('id', id), 'foreign SELECT'), [])
    assert.equal((await b.rpc('get_project_draft', { p_project_id: id })).error?.code, 'IW404')
    assert.equal((await b.rpc('delete_project_draft', { p_project_id: id, p_expected_revision: 1 })).error?.code, 'IW404')
    assert.ok((await unauthenticated.rpc('get_project_draft', { p_project_id: id })).error)
    assert.ok((await b.from('projects').update({ title: 'Prohibido' }).eq('id', id)).error)

    const save = {
      p_project_id: id, p_expected_revision: 1, p_title: 'Editado', p_description: null,
      p_objective: 'Objetivo actualizado', p_wizard_step: 4, p_technologies: ['TypeScript'],
      p_members: [{ ...members[0], skills: ['frontend', 'qa'], availability_hours: 16 }],
    }
    assert.equal((await b.rpc('update_project_draft', save)).error?.code, 'IW404')
    const saves = await Promise.all([
      a.rpc('update_project_draft', save),
      a.rpc('update_project_draft', { ...save, p_title: 'Edición concurrente' }),
    ])
    const succeeded = saves.filter(result => !result.error)
    const rejected = saves.filter(result => result.error)
    assert.equal(succeeded.length, 1)
    assert.equal(rejected.length, 1)
    conflict(rejected[0], 2)
    const saved = succeeded[0].data
    assert.equal(saved.project.revision, 2)
    assert.deepEqual(saved.technologies, ['TypeScript'])
    assert.equal(saved.members[0].availability_hours, 16)
    assert.deepEqual(dataOf(await a.rpc('get_project_draft', { p_project_id: id }), 'retrieve saved'), saved)
    assert.deepEqual(dataOf(await a.rpc('create_project_draft', create), 'replay after edit'), saved)

    const badSave = {
      ...save, p_project_id: foreignDraft.project.id, p_expected_revision: 1,
      p_members: [{ ...members[0], id: randomUUID() }],
    }
    assert.equal((await b.rpc('update_project_draft', badSave)).error?.code, 'IW422')
    assert.deepEqual(dataOf(await b.rpc('get_project_draft', { p_project_id: foreignDraft.project.id }), 'foreign rollback'), foreignDraft)
    conflict(await a.rpc('delete_project_draft', { p_project_id: id, p_expected_revision: 1 }), 2)
    assert.deepEqual(dataOf(await a.rpc('delete_project_draft', { p_project_id: id, p_expected_revision: 2 }), 'delete own draft'),
      { project_id: id, revision: 2, deleted: true })
    assert.equal((await a.rpc('get_project_draft', { p_project_id: id })).error?.code, 'IW404')
    assert.deepEqual(dataOf(await a.from('projects').select('id').eq('planning_state', 'draft'), 'list after deletion'), [])
    assert.equal(dataOf(await a.from('workers').select('id').eq('id', worker.id), 'worker remains').length, 1)
  } finally {
    // Admin credentials are used exclusively to remove these newly-created local
    // Auth fixtures; neither the keys nor the session tokens are logged.
    for (const id of users) {
      const result = await admin.auth.admin.deleteUser(id)
      assert.equal(result.error?.code ?? null, null, 'clean up local Auth fixture')
    }
  }
})
```

### Ejecutor compartido de las pruebas HTTP — `run_project_draft_api.ps1`

Ruta relativa: `supabase/tests/run_project_draft_api.ps1`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\tests\run_project_draft_api.ps1`

**Comportamiento verificado**

- Script de apoyo, sin casos de prueba propios. Limita la selección a las dos suites HTTP, comprueba que el proyecto no está vinculado a un entorno remoto y que la URL es local.
- Obtiene las claves desde Supabase CLI en WSL, ejecuta Node con variables temporales y las elimina en finally.

**Comando de ejecución**

```powershell
& .\supabase\tests\run_project_draft_api.ps1
```

**Código fuente completo**

```powershell
param(
  [ValidateSet('project_draft_api.test.mjs', 'project_design_api.test.mjs')]
  [string]$TestFile = 'project_draft_api.test.mjs'
)
# Run the real Auth/PostgREST integration test from Windows against Ubuntu WSL.
# Local credentials are passed only to the test process and never printed.
$ErrorActionPreference = 'Stop'
$repository = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if ($repository -notmatch '^[A-Za-z]:') {
  throw 'Run from a repository on a Windows drive mounted in WSL.'
}
$linuxPath = '/mnt/' + $repository.Substring(0, 1).ToLowerInvariant() +
  $repository.Substring(2).Replace('\', '/')
$localLines = @(wsl.exe -d Ubuntu --cd $linuxPath -- bash -c 'test ! -f supabase/.temp/project-ref && ~/.local/bin/supabase status -o env 2>/dev/null' 2>$null)
if ($LASTEXITCODE -ne 0) {
  throw 'Could not read the isolated local Supabase parameters.'
}
$localValues = @{}
foreach ($entry in $localLines) {
  if ($entry -match '^(API_URL|ANON_KEY|PUBLISHABLE_KEY|SERVICE_ROLE_KEY|SECRET_KEY)=(.*)$') {
    $localValues[$Matches[1]] = $Matches[2].Trim().Trim('"')
  }
}
if ($localValues['API_URL'] -notin @('http://127.0.0.1:54321', 'http://localhost:54321')) {
  throw 'Refusing an endpoint other than the expected local Supabase instance.'
}
$publicKey = if ($localValues['ANON_KEY']) { $localValues['ANON_KEY'] } else { $localValues['PUBLISHABLE_KEY'] }
$serviceKey = if ($localValues['SERVICE_ROLE_KEY']) { $localValues['SERVICE_ROLE_KEY'] } else { $localValues['SECRET_KEY'] }
if (-not $publicKey -or -not $serviceKey) {
  throw 'Local test authentication keys are unavailable.'
}

$testExit = 1
Push-Location $repository
try {
  $env:INWU_LOCAL_TEST_URL = $localValues['API_URL']
  $env:INWU_LOCAL_TEST_PUBLISHABLE_KEY = $publicKey
  $env:INWU_LOCAL_TEST_SERVICE_KEY = $serviceKey
  node --test (Join-Path $PSScriptRoot $TestFile)
  $testExit = $LASTEXITCODE
} finally {
  Remove-Item Env:INWU_LOCAL_TEST_URL, Env:INWU_LOCAL_TEST_PUBLISHABLE_KEY,
    Env:INWU_LOCAL_TEST_SERVICE_KEY -ErrorAction SilentlyContinue
  Pop-Location
}
exit $testExit
```

## 4. Concurrencia

### Carreras reales entre sesiones PostgreSQL (4.1) — `project_persistence_concurrency.sh`

Ruta relativa: `supabase/tests/project_persistence_concurrency.sh`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\tests\project_persistence_concurrency.sh`

**Comportamiento verificado**

- Dos sesiones compiten por reservar la última de cinco posiciones. El índice único permite exactamente una aceptación y un conflicto.
- Dos sesiones actualizan un proyecto con revisión 1. Solo una modificación tiene éxito y la revisión final es 2.
- Sincronización mediante pg_stat_activity y pg_sleep para observar transacciones solapadas.
- Limpieza de los datos de prueba y de los archivos temporales al terminar.

**Comando de ejecución**

```bash
test ! -f supabase/.temp/project-ref && sed 's/\r$//' supabase/tests/project_persistence_concurrency.sh | bash
```

**Código fuente completo**

```bash
#!/usr/bin/env bash
# Real independent PostgreSQL sessions against the local Supabase container.
set -euo pipefail

container=supabase_db_inwu
owner_id=12000000-0000-4000-8000-000000000001
project_id=32000000-0000-4000-8000-000000000001

test "$(docker inspect -f '{{.Name}}' "$container")" = "/$container"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT

local_psql() {
  docker exec -i "$container" psql -X -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
}

local_psql <<'SQL'
begin;
insert into auth.users (id) values ('12000000-0000-4000-8000-000000000001');
insert into public.projects (id, owner_id, title, planning_state)
values ('32000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001', 'Prueba concurrencia', 'draft');
insert into public.project_designs (project_id, owner_id, position, original_name, content_type, byte_size, sha256)
select '32000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001',
       position, 'fixture.png', 'image/png', 100, repeat('a', 64)
from generate_series(0, 3) position;
commit;
SQL

cleanup() {
  # Test metadata only: this script never uploads files to Storage.
  local_psql <<'SQL'
begin;
delete from public.project_designs where project_id = '32000000-0000-4000-8000-000000000001';
delete from auth.users where id = '12000000-0000-4000-8000-000000000001';
commit;
SQL
  rm -rf -- "$scratch"
}
trap cleanup EXIT

wait_for_sleep() {
  local application_name="$1"
  local attempt
  for attempt in {1..20}; do
    if test "$(local_psql -c "select count(*) from pg_stat_activity where application_name = '$application_name' and wait_event = 'PgSleep'")" = 1; then
      return
    fi
    sleep 0.15
  done
  echo "No se observó una transacción concurrente activa."
  return 1
}

reserve_slot() {
  docker exec -i -e "PGAPPNAME=$1" "$container" psql -X -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
do $$
begin
  insert into public.project_designs (project_id, owner_id, position, original_name, content_type, byte_size, sha256)
  values ('32000000-0000-4000-8000-000000000001', '12000000-0000-4000-8000-000000000001',
          4, 'concurrent.png', 'image/png', 100, repeat('b', 64));
  perform pg_sleep(3);
  raise notice 'RESERVATION_ACCEPTED';
exception when unique_violation then
  raise notice 'RESERVATION_CONFLICT';
end;
$$;
SQL
}

reserve_slot inwu_slot_first >"$scratch/slot-first" 2>&1 &
first=$!
wait_for_sleep inwu_slot_first
reserve_slot inwu_slot_second >"$scratch/slot-second" 2>&1 &
second=$!
wait "$first"
wait "$second"
test "$(cat "$scratch/slot-first" "$scratch/slot-second" | grep -c RESERVATION_ACCEPTED)" = 1
test "$(cat "$scratch/slot-first" "$scratch/slot-second" | grep -c RESERVATION_CONFLICT)" = 1
test "$(local_psql -c "select count(*) from public.project_designs where project_id='$project_id' and upload_state <> 'deleted'")" = 5
echo "PASS: dos reservas concurrentes para el último hueco; solo una aceptada."

update_revision() {
  docker exec -i -e "PGAPPNAME=$1" "$container" psql -X -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
do $$
declare
  changed integer;
begin
  update public.projects set title = 'Edición concurrente'
    where id = '32000000-0000-4000-8000-000000000001' and revision = 1;
  get diagnostics changed = row_count;
  if changed = 1 then
    perform pg_sleep(3);
    raise notice 'REVISION_ACCEPTED';
  else
    raise notice 'REVISION_CONFLICT';
  end if;
end;
$$;
SQL
}

update_revision inwu_revision_first >"$scratch/revision-first" 2>&1 &
first=$!
wait_for_sleep inwu_revision_first
update_revision inwu_revision_second >"$scratch/revision-second" 2>&1 &
second=$!
wait "$first"
wait "$second"
test "$(cat "$scratch/revision-first" "$scratch/revision-second" | grep -c REVISION_ACCEPTED)" = 1
test "$(cat "$scratch/revision-first" "$scratch/revision-second" | grep -c REVISION_CONFLICT)" = 1
test "$(local_psql -c "select revision from public.projects where id='$project_id' and owner_id='$owner_id'")" = 2
echo "PASS: dos escrituras concurrentes con revisión 1; una aceptada y una rechazada."
```

Las suites HTTP también cubren concurrencia: project_draft_api.test.mjs prueba solicitudes concurrentes de creación y guardado; project_design_api.test.mjs prueba cuatro reservas simultáneas con dos posiciones disponibles. Sus códigos y comandos están en las secciones 3 y 6.

## 5. Storage

### Máquina de estados y recuperación SQL (4.4) — `project_design_storage.sql`

Ruta relativa: `supabase/tests/project_design_storage.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\tests\project_design_storage.sql`

**Comportamiento verificado**

- Bucket privado con límite de 5 MiB y permisos de ejecución reservados al servidor.
- Reserva idempotente, incremento de revisión y rechazo de un propietario ajeno.
- Exclusión de operaciones simultáneas con lease activo; prohibición de confirmar una imagen sin objeto y de descartar un borrador durante la subida.
- Simulación de expiración de reserva y lease, renovación del token de operación, rechazo del token obsoleto y respeto de la cuarentena.
- Reconciliación de una reserva expirada, eliminación lógica, conservación de la clave idempotente y liberación de posición.
- Bloqueo de nuevas reservas durante el descarte, reintento y eliminación final del borrador.

**Comando de ejecución**

```bash
test ! -f supabase/.temp/project-ref && docker exec -i supabase_db_inwu psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/project_design_storage.sql
```

**Código fuente completo**

```sql
-- Database-level state machine, lease fencing and recovery. Runs with rollback.
begin;
insert into auth.users(id,is_anonymous) values
 ('14000000-0000-4000-8000-000000000001',true),
 ('14000000-0000-4000-8000-000000000002',true);
insert into public.projects(id,owner_id,title,planning_state) values
 ('34000000-0000-4000-8000-000000000001','14000000-0000-4000-8000-000000000001','Storage SQL','draft');

do $$
declare
  owner constant uuid := '14000000-0000-4000-8000-000000000001';
  foreign_owner constant uuid := '14000000-0000-4000-8000-000000000002';
  project constant uuid := '34000000-0000-4000-8000-000000000001';
  request_id constant uuid := '44000000-0000-4000-8000-000000000001';
  design jsonb; claimed jsonb; recovered jsonb;
  design_id uuid; token uuid; revision bigint;
begin
  assert exists(select 1 from storage.buckets where id='inwu-project-designs' and not public and file_size_limit=5242880);
  assert not has_function_privilege('authenticated','public.reserve_project_design(uuid,uuid,uuid,text,text,bigint,text)','execute');
  assert has_function_privilege('service_role','public.reserve_project_design(uuid,uuid,uuid,text,text,bigint,text)','execute');
  assert not has_function_privilege('anon','public.finish_project_design(uuid,uuid,uuid,uuid,text)','execute');
  design := public.reserve_project_design(owner,project,request_id,'screen.png','image/png',100,repeat('a',64));
  design_id := (design->>'id')::uuid;
  assert design = public.reserve_project_design(owner,project,request_id,'screen.png','image/png',100,repeat('a',64));
  assert (select p.revision from public.projects p where id=project)=2;
  begin
    perform public.claim_project_design(foreign_owner,project,design_id,'upload');
    raise exception 'foreign claim accepted';
  exception when sqlstate 'IW404' then null; end;
  claimed := public.claim_project_design(owner,project,design_id,'upload');
  token := (claimed->>'lease_token')::uuid;
  begin
    perform public.claim_project_design(owner,project,design_id,'delete');
    raise exception 'concurrent operation accepted';
  exception when sqlstate 'IW409' then null; end;
  begin
    perform public.finish_project_design(owner,project,design_id,token,'ready');
    raise exception 'confirmed without object';
  exception when sqlstate 'IW409' then null; end;
  begin
    perform public.begin_project_discard(owner,project,2);
    raise exception 'discard accepted during upload';
  exception when sqlstate 'IW409' then null; end;

  -- Simulate elapsed time without sleeping or exposing a production test API.
  update public.project_designs set lease_until=clock_timestamp()-interval '1 minute',
    reservation_expires_at=clock_timestamp()-interval '1 second' where id=design_id;
  recovered := public.claim_project_design(owner,project,design_id,'reconcile');
  assert (recovered->>'lease_token')::uuid <> token;
  assert (recovered->>'purge_after')::timestamptz > clock_timestamp();
  begin
    perform public.finish_project_design(owner,project,design_id,token,'deleted');
    raise exception 'stale lease accepted';
  exception when sqlstate 'IW409' then null; end;
  begin
    perform public.finish_project_design(owner,project,design_id,(recovered->>'lease_token')::uuid,'deleted');
    raise exception 'quarantine bypassed';
  exception when sqlstate 'IW409' then null; end;
  perform public.finish_project_design(owner,project,design_id,(recovered->>'lease_token')::uuid,'retry');
  update public.project_designs set purge_after=clock_timestamp()-interval '1 second' where id=design_id;
  recovered := public.claim_project_design(owner,project,design_id,'reconcile');
  design := public.finish_project_design(owner,project,design_id,(recovered->>'lease_token')::uuid,'deleted');
  assert design->>'upload_state'='deleted';
  assert (select p.revision from public.projects p where id=project)=3;
  assert (public.reserve_project_design(owner,project,request_id,'screen.png','image/png',100,repeat('a',64))->>'upload_state')='deleted';
  perform public.begin_project_discard(owner,project,3);
  begin
    perform public.reserve_project_design(owner,project,gen_random_uuid(),'new.png','image/png',100,repeat('a',64));
    raise exception 'reservation accepted during discard';
  exception when sqlstate 'IW409' then null; end;
  assert (public.begin_project_discard(owner,project,3)->>'revision')='4';
  assert (public.finish_project_discard(owner,project)->>'deleted')='true';
  assert not exists(select 1 from public.projects where id=project);
end;
$$;
rollback;
```

La verificación física de los objetos y el flujo real de Storage se cubren mediante la suite HTTP de la sección 6.

## 6. Edge Functions

Si el Edge Runtime inició antes de existir project-designs, servir la función desde otra terminal WSL mientras se ejecuta la prueba HTTP:

```bash
test ! -f supabase/.temp/project-ref && ~/.local/bin/supabase functions serve project-designs --no-verify-jwt
```

El handler de project-designs verifica el token Bearer mediante Supabase Auth.

### Ciclo de vida de diseños privados con servicios reales (4.4) — `project_design_api.test.mjs`

Ruta relativa: `supabase/tests/project_design_api.test.mjs`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\tests\project_design_api.test.mjs`

**Comportamiento verificado**

- Integración local de Auth, Edge Runtime, PostgREST, PostgreSQL y Storage; compatibilidad del bucket histórico y creación de la demo.
- Reserva de posición, ruta canónica derivada del propietario y repetición idempotente; rechazo de cambios al repetir la clave y de nombres con rutas.
- Rechazo de cargas directas al bucket, RPC privilegiadas, identificadores ajenos, descargas de diseños pendientes y creación de URLs firmadas.
- Validación de PNG, JPEG y WebP, bytes descargados con digest coincidente, archivo falso y tamaño superior a 5 MiB.
- Reconciliación de un objeto subido sin confirmar, eliminación de un objeto corrupto, recuperación de eliminación física sin confirmación de metadatos y reserva pendiente sin objeto.
- Reservas simultáneas limitadas a cinco diseños activos; bloqueo del borrado directo del proyecto con diseños.
- Eliminaciones idempotentes y descarte coordinado de borradores con eliminación física comprobada.
- Limpieza de cuentas y proyectos de prueba; los fallos de limpieza conservan la información necesaria para reconciliar.

**Comando de ejecución**

```powershell
& .\supabase\tests\run_project_design_api.ps1
```

**Código fuente completo**

```javascript
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'

const url = process.env.INWU_LOCAL_TEST_URL
const pub = process.env.INWU_LOCAL_TEST_PUBLISHABLE_KEY
const service = process.env.INWU_LOCAL_TEST_SERVICE_KEY
const bucket = 'inwu-project-designs'
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
const bytes = await readFile('public/examples/dashboard.png')
const digest = b => createHash('sha256').update(b).digest('hex')
function ok(result) {
  assert.ifError(result.error)
  return result.data
}
function metadata(project_id, file = bytes, original_name = 'screen.png') {
  return { action: 'reserve', project_id, request_id: randomUUID(), original_name,
    content_type: 'image/png', byte_size: file.length, sha256: digest(file) }
}
test('private design lifecycle using real Auth, Edge, Storage and PostgreSQL', { timeout: 180000 }, async () => {
  assert.ok(['http://127.0.0.1:54321', 'http://localhost:54321'].includes(url))
  assert.ok(pub && service)
  const a = createClient(url, pub, options), b = createClient(url, pub, options)
  const admin = createClient(url, service, options)
  const users = [], projects = []
  async function call(client, body, expected = 200) {
    const session = ok(await client.auth.getSession()).session
    const headers = { apikey: pub, Authorization: 'Bearer ' + session.access_token }
    if (!(body instanceof FormData)) headers['Content-Type'] = 'application/json'
    const response = await fetch(url + '/functions/v1/project-designs', {
      method: 'POST', headers, body: body instanceof FormData ? body : JSON.stringify(body),
    })
    const data = await response.json()
    assert.equal(response.status, expected, JSON.stringify(data))
    return data
  }
  async function draft(client) {
    const p = ok(await client.rpc('create_project_draft', { p_request_id: randomUUID(), p_title: 'Storage integration' })).project
    projects.push([client, p.id])
    return p.id
  }
  function upload(project_id, d, payload = bytes, name = 'screen.png', type = 'image/png') {
    const form = new FormData()
    form.set('action', 'upload')
    form.set('project_id', project_id)
    form.set('design_id', d.id)
    form.set('image', new Blob([payload], { type }), name)
    return form
  }
  try {
    for (const client of [a, b]) users.push(ok(await client.auth.signInAnonymously()).user.id)
    // Legacy quick-analysis bucket still has its original authenticated flow.
    const legacyPath = users[0] + '/' + randomUUID() + '.png'
    ok(await a.storage.from('inwu-images').upload(legacyPath, bytes, { contentType: 'image/png' }))
    try {
      assert.equal(digest(Buffer.from(await ok(await a.storage.from('inwu-images').download(legacyPath)).arrayBuffer())), digest(bytes))
      assert.ok((await b.storage.from('inwu-images').download(legacyPath)).error)
    } finally {
      ok(await a.storage.from('inwu-images').remove([legacyPath]))
    }
    const demo = ok(await a.rpc('create_example_project'))
    assert.ok(demo.project.is_example && demo.tasks.length > 0)
    const project = await draft(a)
    const foreign = await draft(b)
    const request = metadata(project)
    const d = await call(a, { ...request, object_path: users[1] + "/forged.png", owner_id: users[1] })
    assert.equal(d.upload_state, 'pending')
    assert.equal(d.object_path, users[0] + '/' + project + '/' + d.id + '.png')
    assert.equal((await call(a, request)).id, d.id)
    await call(a, { ...request, original_name: 'other.png' }, 409)
    await call(b, request, 404)
    await call(a, { ...metadata(project), original_name: '../screen.png' }, 400)
    await call(a, { ...metadata(project), byte_size: 5242881 }, 413)
    assert.ok((await a.storage.from(bucket).upload(d.object_path, bytes, { contentType: 'image/png' })).error)
    assert.ok((await b.storage.from(bucket).download(d.object_path)).error)
    assert.ok((await a.rpc('claim_project_design', { p_owner: users[0], p_project: project, p_design: d.id, p_action: 'upload' })).error)
    assert.ok((await a.storage.from(bucket).download(d.object_path)).error)
    await call(b, upload(project, d), 404)
    await call(a, upload(foreign, d), 404)
    await call(a, upload(project, d, Buffer.alloc(5242881)), 413)
    await call(a, upload(project, d, Buffer.from('not an image')), 400)
    const fake = Buffer.from('not really a PNG')
    const fakeDesign = await call(a, metadata(project, fake))
    await call(a, upload(project, fakeDesign, fake), 400)
    assert.equal((await call(a, { action: 'delete', project_id: project, design_id: fakeDesign.id })).upload_state, 'deleted')
    const ready = await call(a, upload(project, d))
    assert.equal(ready.upload_state, 'ready')
    assert.equal((await call(a, upload(project, d))).upload_state, 'ready')
    const downloaded = ok(await a.storage.from(bucket).download(d.object_path))
    assert.equal(digest(Buffer.from(await downloaded.arrayBuffer())), digest(bytes))
    assert.ok((await b.storage.from(bucket).download(d.object_path)).error)
    assert.ok((await b.storage.from(bucket).createSignedUrl(d.object_path, 60)).error)
    assert.ok((await a.storage.from(bucket).createSignedUrl(d.object_path, 360000)).error)
    assert.ok((await a.storage.from(bucket).remove([d.object_path])).error ||
      !(await a.storage.from(bucket).download(d.object_path)).error)
    await call(b, { action: 'delete', project_id: project, design_id: d.id }, 404)

    for (const [name, type, encoded] of [["screen.jpg", "image/jpeg", "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDMooorM4z/2Q=="], ["screen.webp", "image/webp", "UklGRiwAAABXRUJQVlA4ICAAAABQAQCdASoIAAgAAUAmJQBOgC6gAP7q00+R5tyLTK0AAA=="]]) {
      const file = Buffer.from(encoded, 'base64')
      const design = await call(a, { ...metadata(project, file, name), content_type: type })
      assert.equal((await call(a, upload(project, design, file, name, type))).upload_state, 'ready')
      assert.equal(digest(Buffer.from(await ok(await a.storage.from(bucket).download(design.object_path)).arrayBuffer())), digest(file))
      const lease = ok(await admin.rpc('claim_project_design', {
        p_owner: users[0], p_project: project, p_design: design.id, p_action: 'delete',
      }))
      ok(await admin.storage.from(bucket).remove([design.object_path]))
      // Physical deletion succeeded, but the metadata transition had to retry.
      ok(await admin.rpc('finish_project_design', {
        p_owner: users[0], p_project: project, p_design: design.id, p_token: lease.lease_token, p_result: 'retry',
      }))
      assert.equal((await call(a, { action: 'reconcile', project_id: project, design_id: design.id })).upload_state, 'deleted')
    }

    // An interrupted operation left a real object before confirmation.
    const interrupted = await call(a, metadata(project))
    ok(await admin.storage.from(bucket).upload(interrupted.object_path, bytes, { contentType: 'image/png' }))
    assert.ok((await a.storage.from(bucket).download(interrupted.object_path)).error)
    assert.equal((await call(a, { action: 'reconcile', project_id: project, design_id: interrupted.id })).upload_state, 'ready')
    const corrupt = Buffer.from(bytes)
    corrupt[Math.floor(corrupt.length / 2)] ^= 255
    const bad = await call(a, metadata(project, corrupt))
    ok(await admin.storage.from(bucket).upload(bad.object_path, corrupt, { contentType: 'image/png' }))
    assert.equal((await call(a, { action: 'reconcile', project_id: project, design_id: bad.id })).upload_state, 'deleted')
    assert.ok((await admin.storage.from(bucket).download(bad.object_path)).error)

    const pending = await call(a, metadata(project))
    assert.equal((await call(a, { action: 'reconcile', project_id: project, design_id: pending.id })).upload_state, 'pending')
    const concurrent = await Promise.all([1, 2, 3, 4].map(async () => {
      const session = ok(await a.auth.getSession()).session
      return fetch(url + '/functions/v1/project-designs', {
        method: 'POST', headers: { apikey: pub, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(metadata(project)),
      })
    }))
    assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 200, 409, 409])
    const current = ok(await a.rpc('get_project_draft', { p_project_id: project }))
    assert.equal(current.designs.length, 5)
    assert.equal((await a.rpc('delete_project_draft', { p_project_id: project, p_expected_revision: current.project.revision })).error.code, 'IW409')
    assert.equal((await call(a, { action: 'delete', project_id: project, design_id: d.id })).upload_state, 'deleted')
    assert.equal((await call(a, { action: 'delete', project_id: project, design_id: d.id })).upload_state, 'deleted')
    assert.ok((await a.storage.from(bucket).download(d.object_path)).error)
    const latest = ok(await a.rpc('get_project_draft', { p_project_id: project }))
    await call(a, { action: 'delete_draft', project_id: project, expected_revision: latest.project.revision })
    assert.equal((await a.rpc('get_project_draft', { p_project_id: project })).error.code, 'IW404')
    assert.ok((await admin.storage.from(bucket).download(interrupted.object_path)).error)
  } finally {
    for (const [client, project] of projects) {
      const result = await client.rpc('get_project_draft', { p_project_id: project })
      if (result.data) {
        try { await call(client, { action: 'delete_draft', project_id: project, expected_revision: result.data.project.revision }) }
        catch { console.warn('Test draft requires local reconciliation:', project) }
      }
    }
    for (const user of users) {
      // A failed cleanup retains its owning account and recoverable metadata.
      const client = user === users[0] ? a : b
      const result = await client.from('projects').select('id').eq('planning_state', 'draft')
      if (!result.error && result.data.length === 0) await admin.auth.admin.deleteUser(user)
    }
  }
})
```

### Ejecutor de integración Storage — `run_project_design_api.ps1`

Ruta relativa: `supabase/tests/run_project_design_api.ps1`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\tests\run_project_design_api.ps1`

**Comportamiento verificado**

- Script de apoyo, sin casos de prueba propios. Invoca el ejecutor compartido con la suite de diseños y conserva su código de salida.

**Comando de ejecución**

```powershell
& .\supabase\tests\run_project_design_api.ps1
```

**Código fuente completo**

```powershell
# Use the same local-only credential guard as the draft API integration test.
& (Join-Path $PSScriptRoot 'run_project_draft_api.ps1') -TestFile 'project_design_api.test.mjs'
exit $LASTEXITCODE
```

### Regresión de analyze-interface y Gemini — `analysis.test.ts`

Ruta relativa: `supabase/tests/analysis.test.ts`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\tests\analysis.test.ts`

**Comportamiento verificado**

- Validación de 19 casos del análisis y sus contratos, incluida la detección de ciclos, referencias ausentes, duplicadas, habilidades inválidas y planes vacíos.
- Respuesta HTTP 201, persistencia de un plan validado y contrato de la RPC de planificación.
- Autorización, MIME falsificado y tamaño superior al límite, antes de llamar al modelo.
- Errores de cuota, indisponibilidad transitoria, reintento y respuestas Gemini malformadas, truncadas o incoherentes sin persistir un proyecto.
- La suite utiliza respuestas simuladas para comprobar las llamadas al modelo y a la API.

**Comando de ejecución**

```powershell
node --experimental-transform-types --test supabase/tests/analysis.test.ts
```

**Código fuente completo**

```typescript
import assert from "node:assert/strict";
import test from "node:test";
import { parseAnalysis } from "../functions/analyze-interface/analysis.ts";
import { createHandler } from "../functions/analyze-interface/handler.ts";

const task = (ref: string, depends_on: string[] = []) => ({
  ref, depends_on, title: `Tarea ${ref}`, description: "Implementar la interfaz",
  required_skills: ["frontend"],
});
const plan = { title: "Demo", tasks: [task("final", ["a", "b"]), task("a"), task("b", ["a"])] };

test("validates acyclic graphs, forward references and diamonds without reordering the plan", () => {
  const diamond = { ...plan, tasks: [...plan.tasks, task("end", ["final", "b"])] };
  assert.deepEqual(parseAnalysis(diamond), diamond);
});

const invalid = [
  ["circular graph", [task("a", ["b"]), task("b", ["a"]), task("independent")], /circulares/],
  ["missing prerequisite", [task("a", ["b"])], /inexistente/],
  ["self dependency", [task("a", ["a"])], /Autorreferencia/],
  ["duplicate prerequisites", [task("a"), task("b", ["a", "a"])], /duplicados/],
  ["duplicate references", [task("a"), task(" a ")], /duplicadas/],
  ["unknown skills", [{ ...task("a"), required_skills: ["other"] }], /Habilidades/],
  ["duplicate skills", [{ ...task("a"), required_skills: ["frontend", "frontend"] }], /duplicados/],
  ["missing skills", [{ ...task("a"), required_skills: [] }], /Habilidades/],
  ["blank description", [{ ...task("a"), description: "  " }], /texto válido/],
  ["empty plan", [], /sin tareas/],
] as const;
for (const [label, tasks, message] of invalid) {
  test(`rejects ${label}`, () => assert.throws(() => parseAnalysis({ title: "Demo", tasks }), message));
}

const config = { supabaseUrl: "https://example.test", anonKey: "public", serviceKey: "server", geminiKey: "gemini" };
const owner = "c2aac38d-dcff-4a6b-9dfd-cdffe8fb6852";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=",
  "base64",
);
function upload(data: Uint8Array = png, type = "image/png", token = "Bearer session") {
  const form = new FormData();
  form.set("image", new Blob([new Uint8Array(data)], { type }), "ui.png");
  return new Request("https://example.test/analyze-interface", {
    method: "POST", headers: { authorization: token }, body: form,
  });
}

const geminiResponse = (value: string, finishReason = "STOP") => Response.json({
  candidates: [{ finishReason, content: { parts: [{ text: value }] } }],
});

function stub(upstream: Response, authStatus = 200) {
  const requests: { url: string; init?: RequestInit }[] = [];
  const board = { project: { id: "demo" }, tasks: [] };
  const handler = createHandler(config, async (input, init) => {
    const url = String(input);
    requests.push({ url, init });
    if (url.endsWith("/auth/v1/user")) {
      return Response.json({ id: owner, role: "authenticated" }, { status: authStatus });
    }
    if (url.includes("generativelanguage.googleapis.com")) return upstream;
    assert.equal(url, `${config.supabaseUrl}/rest/v1/rpc/create_interface_plan`);
    return Response.json(board);
  });
  return { requests, board, handler };
}

test("POST returns 201 with the persisted Board and sends only the validated plan to the RPC", async () => {
  const { handler, requests, board } = stub(geminiResponse(JSON.stringify(plan)));
  const response = await handler(upload());
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), board);
  assert.equal(requests.length, 3);
  const modelRequest = JSON.parse(String(requests[1].init?.body));
  assert.equal(modelRequest.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(modelRequest.generationConfig.responseJsonSchema.required, ["title", "tasks"]);
  assert.equal(modelRequest.contents[0].parts[1].inlineData.data, png.toString("base64"));
  assert.deepEqual(JSON.parse(String(requests[2].init?.body)), { p_owner_id: owner, p_analysis: plan });
});

test("rejects unauthorized requests before calling Gemini", async () => {
  const { handler, requests } = stub(new Response(), 401);
  const response = await handler(upload());
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, "unauthenticated");
  assert.equal(requests.length, 1);
});

test("rejects spoofed MIME and files above 5 MiB before calling Gemini", async () => {
  const { handler, requests } = stub(new Response());
  for (const incoming of [upload(png, "image/jpeg"), upload(new Uint8Array(5 * 1024 * 1024 + 1))]) {
    const response = await handler(incoming);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "invalid_image");
  }
  assert.equal(requests.length, 2);
});

test("returns a distinct quota error and does not persist a project", async () => {
  const { handler, requests } = stub(new Response(null, { status: 429 }));
  const response = await handler(upload());
  assert.equal(response.status, 429);
  assert.equal((await response.json()).code, "gemini_quota");
  assert.equal(requests.length, 2);
});

test("retries transient Gemini unavailability once and does not persist if it continues", async () => {
  const { handler, requests } = stub(new Response(null, { status: 503 }));
  const response = await handler(upload());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "gemini_unavailable");
  assert.equal(requests.length, 3);
  assert.equal(requests[1].url, requests[2].url);
});

for (const [label, response] of [
  ["malformed JSON", geminiResponse("{")],
  ["truncated generation", geminiResponse(JSON.stringify(plan), "MAX_TOKENS")],
  ["missing dependency", geminiResponse(JSON.stringify({ ...plan, tasks: [task("a", ["b"])] }))],
] as const) {
  test(`returns analysis_failed with no persistence after ${label}`, async () => {
    const { handler, requests } = stub(response);
    const result = await handler(upload());
    assert.equal(result.status, 502);
    const error = await result.json();
    assert.equal(error.code, "analysis_failed");
    assert.equal(requests.length, 2);
  });
}
```

## 7. Regresión complementaria del asistente

### Validaciones del flujo de creación de proyectos — `projectDraft.test.ts`

Ruta relativa: `tests/projectDraft.test.ts`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\tests\projectDraft.test.ts`

**Comportamiento verificado**

- Nueve casos de validación del nombre, información opcional, formatos, tamaño y cantidad de imágenes.
- Selección duplicada de archivos, conservación de imágenes válidas al rechazar entradas inválidas y revisión final de diseños.
- Normalización de tecnologías personalizadas, duplicados y límites de longitud.
- Nombres de integrantes, habilidades, disponibilidad entera entre 0 y 168 horas, equipo vacío y reutilización duplicada de trabajadores.

**Comando de ejecución**

```powershell
npm.cmd run test:frontend
```

**Código fuente completo**

```typescript
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addDesigns, addTechnology, MAX_DESIGNS, MAX_PROJECT_NAME, newProjectDraft,
  validateMember, validateStep,
} from '../src/projectDraft.ts'
import type { DraftMember } from '../src/projectDraft.ts'

const image = (name: string, type = 'image/png', size = 128) =>
  new File([new Uint8Array(size)], name, { type, lastModified: 1 })

const member: DraftMember = { id: 'local-1', name: 'Ana', skills: ['frontend', 'qa'], availability: '40' }

test('validates project name and retains optional information', () => {
  const draft = newProjectDraft()
  assert.equal(validateStep(draft, 0).length, 1)
  assert.equal(validateStep({ ...draft, name: '   ' }, 0).length, 1)
  assert.equal(validateStep({ ...draft, name: 'a'.repeat(MAX_PROJECT_NAME + 1) }, 0).length, 1)
  assert.deepEqual(validateStep({ ...draft, name: '  InWU  ', description: 'App', objective: 'Organizar tareas' }, 0), [])
})

test('accepts supported image types, including the exact size limit', () => {
  const files = [image('a.png'), image('b.jpg', 'image/jpeg'), image('c.webp', 'image/webp', 5 * 1024 * 1024)]
  assert.deepEqual(addDesigns([], files), { files, errors: [] })
})

test('rejects invalid type, empty file and oversized image without dropping valid files', () => {
  const accepted = image('a.png')
  const valid = image('b.jpg', 'image/jpeg')
  const result = addDesigns([accepted], [image('x.pdf', 'application/pdf'), image('empty.png', 'image/png', 0), image('large.png', 'image/png', 5 * 1024 * 1024 + 1), valid])
  assert.deepEqual(result.files, [accepted, valid])
  assert.equal(result.errors.length, 3)
})

test('enforces maximum designs across separate upload batches', () => {
  const first = Array.from({ length: MAX_DESIGNS - 1 }, (_, index) => image(`first-${index}.png`))
  const result = addDesigns(first, [image('last.png'), image('extra.png')])
  assert.equal(result.files.length, MAX_DESIGNS)
  assert.equal(result.errors.length, 1)
  assert.equal(first.length, MAX_DESIGNS - 1)
})

test('duplicate selection preserves existing images and does not consume capacity', () => {
  const original = image('same.png')
  const second = image('different.png')
  const result = addDesigns([original], [image('same.png'), second])
  assert.deepEqual(result.files, [original, second])
  assert.match(result.errors[0], /ya está incluida/)
})

test('requires at least one image and revalidates the design list at review', () => {
  assert.equal(validateStep(newProjectDraft(), 1).length, 1)
  const valid = { ...newProjectDraft(), name: 'App', designs: [image('a.png')] }
  assert.deepEqual(validateStep(valid, 3), [])
  assert.equal(validateStep({ ...valid, designs: [image('bad.txt', 'text/plain')] }, 3).length, 1)
})

test('normalizes custom technologies, rejects blank and duplicate names', () => {
  assert.deepEqual(addTechnology([], '  Astro  '), { technologies: ['Astro'], error: '' })
  assert.deepEqual(addTechnology([], 'react'), { technologies: ['React'], error: '' })
  assert.ok(addTechnology(['Astro'], ' astro ').error)
  assert.ok(addTechnology([], '  ').error)
  assert.ok(addTechnology([], 'a'.repeat(51)).error)
})

test('validates members with multiple skills and whole hours within a week', () => {
  assert.deepEqual(validateMember(member), [])
  for (const availability of ['0', '168']) assert.deepEqual(validateMember({ ...member, availability }), [])
  for (const availability of ['', '-1', '169', '3.5', 'NaN']) assert.ok(validateMember({ ...member, availability }).length)
  assert.ok(validateMember({ ...member, name: ' ' }).length)
  assert.ok(validateMember({ ...member, skills: [] }).length)
  assert.ok(validateMember({ ...member, skills: ['qa', 'qa'] }).length)
})

test('allows an empty team but rejects a worker reused more than once', () => {
  const draft = newProjectDraft()
  assert.deepEqual(validateStep(draft, 2), [])
  const members = [{ ...member, workerId: 'worker-a' }, { ...member, id: 'local-2', workerId: 'worker-a' }]
  assert.ok(validateStep({ ...draft, members }, 2).length)
})
```

## 8. Compilación de regresión

Comprobación de TypeScript y compilación de Vite. Corresponde al script build definido en package.json.

```powershell
npm.cmd run build
```

La referencia histórica de resultados está en docs/DEVELOPMENT_STATUS.md. Este documento se generó leyendo el código existente y no ejecutando las suites.
