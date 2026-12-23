# InWU 2.0 — Migraciones SQL del bloque 4.4

Revisión técnica del almacenamiento privado de diseños.

**Rama de Git** — `feat/project-persistence`

## Migraciones completas

Las siguientes tres migraciones se reproducen en su orden original.

### 1. 20261220094000_inwu_project_design_storage.sql

Ruta relativa: `supabase/migrations/20261220094000_inwu_project_design_storage.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\migrations\20261220094000_inwu_project_design_storage.sql`

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inwu-project-designs', 'inwu-project-designs', false, 5242880,
  array['image/png', 'image/jpeg', 'image/webp']);

create policy inwu_designs_read_validated
on storage.objects for select to authenticated
using (bucket_id = 'inwu-project-designs' and exists (
  select 1 from public.project_designs d
  where d.object_path = name and d.owner_id = (select auth.uid())
    and d.upload_state = 'ready'
));

alter table public.projects add column discard_revision bigint check (discard_revision > 0);
alter table public.project_designs
  add column reservation_expires_at timestamptz not null default (now() + interval '30 minutes'),
  add column lease_token uuid,
  add column lease_until timestamptz,
  add column lease_kind text check (lease_kind in ('upload', 'reconcile', 'delete')),
  add column purge_after timestamptz,
  add constraint project_design_lease_complete check (
    (lease_token is null and lease_until is null and lease_kind is null) or
    (lease_token is not null and lease_until is not null and lease_kind is not null)
  );

-- All operations lock the parent first. The existing revision trigger is the
-- only process that increments a project revision.
create function inwu_private.storage_draft(p_owner uuid, p_project uuid)
returns public.projects language plpgsql set search_path = '' as $$
declare p public.projects;
begin
  select * into p from public.projects
  where id = p_project and owner_id = p_owner and planning_state = 'draft' for update;
  if not found then raise sqlstate 'IW404' using message = 'Draft not found'; end if;
  return p;
end;
$$;

create or replace function inwu_private.lock_project_draft(
  p_project_id uuid, p_owner_id uuid, p_expected_revision bigint
)
returns bigint language plpgsql set search_path = '' as $$
declare p public.projects;
begin
  if p_expected_revision is null or p_expected_revision < 1 then
    raise sqlstate 'IW422' using message = 'Invalid expected revision';
  end if;
  p := inwu_private.storage_draft(p_owner_id, p_project_id);
  if p.discard_revision is not null then
    raise sqlstate 'IW409' using message = 'Discard in progress',
      detail = jsonb_build_object('reason','discard_in_progress','current_revision',p.revision)::text;
  end if;
  if p.revision <> p_expected_revision then
    raise sqlstate 'IW409' using message = 'Revision conflict',
      detail = jsonb_build_object('reason','revision_conflict','current_revision',p.revision)::text;
  end if;
  return p.revision;
end;
$$;

create function public.reserve_project_design(
  p_owner uuid, p_project uuid, p_request uuid, p_name text,
  p_type text, p_size bigint, p_sha256 text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.projects; d public.project_designs; slot smallint;
begin
  p := inwu_private.storage_draft(p_owner,p_project);
  if p.discard_revision is not null then raise sqlstate 'IW409' using message = 'Discard in progress'; end if;
  if p_request is null or p_name is null or char_length(p_name) not between 1 and 255
    or p_name ~ '[[:cntrl:]/\\]' or p_type is null
    or not ((p_type = 'image/png' and lower(p_name) ~ '\.png$')
      or (p_type = 'image/jpeg' and lower(p_name) ~ '\.jpe?g$')
      or (p_type = 'image/webp' and lower(p_name) ~ '\.webp$'))
    or p_size is null or p_size not between 1 and 5242880
    or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise sqlstate 'IW422' using message = 'Invalid design metadata';
  end if;
  select * into d from public.project_designs where project_id=p_project and upload_request_id=p_request;
  if found then
    if (d.original_name,d.content_type,d.byte_size,d.sha256) is distinct from (p_name,p_type,p_size,p_sha256) then
      raise sqlstate 'IW409' using message = 'Reservation key already used';
    end if;
    return to_jsonb(d);
  end if;
  select s into slot from generate_series(0,4) s
  where not exists (select 1 from public.project_designs x where x.project_id=p_project
    and x.position=s and x.upload_state <> 'deleted') order by s limit 1;
  if not found then raise sqlstate 'IW409' using message = 'Five active designs already reserved'; end if;
  insert into public.project_designs(project_id,owner_id,upload_request_id,position,original_name,content_type,byte_size,sha256)
    values(p_project,p_owner,p_request,slot,p_name,p_type,p_size,p_sha256) returning * into d;
  update public.projects set updated_at=clock_timestamp() where id=p_project;
  return to_jsonb(d);
end;
$$;

create function public.claim_project_design(p_owner uuid,p_project uuid,p_design uuid,p_action text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.projects; d public.project_designs;
begin
  p := inwu_private.storage_draft(p_owner,p_project);
  select * into d from public.project_designs where id=p_design and project_id=p_project and owner_id=p_owner for update;
  if not found then raise sqlstate 'IW404' using message = 'Design not found'; end if;
  if p_action is null or p_action not in ('upload','reconcile','delete') then
    raise sqlstate 'IW422' using message = 'Invalid action';
  end if;
  if d.lease_until > clock_timestamp() then raise sqlstate 'IW409' using message = 'Design operation in progress'; end if;
  if p_action='upload' and (p.discard_revision is not null or d.upload_state not in ('pending','ready')
    or (d.upload_state='pending' and d.reservation_expires_at <= clock_timestamp())) then
    raise sqlstate 'IW409' using message = 'Reservation unavailable';
  end if;
  if d.upload_state='ready' and p_action <> 'delete' and p.discard_revision is null then
    return to_jsonb(d) || jsonb_build_object('lease_token',null);
  end if;
  if p.discard_revision is not null or d.upload_state in ('deleting','deleted') then p_action := 'delete'; end if;
  if p_action='delete' and d.upload_state not in ('deleting','deleted') then
    update public.project_designs set upload_state='deleting' where id=d.id;
    update public.projects set updated_at=clock_timestamp() where id=p_project;
  end if;
  update public.project_designs set
    purge_after=case when d.lease_kind='upload' then greatest(d.purge_after,d.lease_until + interval '5 minutes')
      else d.purge_after end,
    lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '5 minutes',lease_kind=p_action
  where id=d.id returning * into d;
  return to_jsonb(d);
end;
$$;

create function public.finish_project_design(
  p_owner uuid,p_project uuid,p_design uuid,p_token uuid,p_result text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.projects; d public.project_designs; old_state text; object_exists boolean;
begin
  p := inwu_private.storage_draft(p_owner,p_project);
  select * into d from public.project_designs where id=p_design and project_id=p_project and owner_id=p_owner for update;
  if not found then raise sqlstate 'IW404' using message = 'Design not found'; end if;
  if p_token is null or d.lease_token is distinct from p_token or d.lease_until <= clock_timestamp() then
    raise sqlstate 'IW409' using message = 'Operation lease lost';
  end if;
  old_state := d.upload_state;
  select exists(select 1 from storage.objects where bucket_id='inwu-project-designs' and name=d.object_path) into object_exists;
  if p_result='ready' then
    if not object_exists or d.upload_state <> 'pending' or d.lease_kind not in ('upload','reconcile')
      or p.discard_revision is not null then raise sqlstate 'IW409' using message = 'Cannot confirm design'; end if;
    update public.project_designs set upload_state='ready',confirmed_at=clock_timestamp() where id=d.id;
  elsif p_result='deleted' then
    if object_exists or d.upload_state='ready' then raise sqlstate 'IW409' using message = 'Object still present or available'; end if;
    if d.purge_after > clock_timestamp() then raise sqlstate 'IW409' using message = 'Awaiting interrupted upload quarantine'; end if;
    update public.project_designs set upload_state='deleted',deleted_at=coalesce(deleted_at,clock_timestamp()) where id=d.id;
  elsif p_result='retry' then
    -- Ambiguous writes can still complete after the caller times out.
    if d.lease_kind='upload' then
      update public.project_designs set purge_after=greatest(purge_after,clock_timestamp()+interval '5 minutes') where id=d.id;
    end if;
  else raise sqlstate 'IW422' using message = 'Invalid operation result';
  end if;
  update public.project_designs set lease_token=null,lease_until=null,lease_kind=null where id=d.id returning * into d;
  if d.upload_state <> old_state then update public.projects set updated_at=clock_timestamp() where id=p_project; end if;
  return to_jsonb(d);
end;
$$;

create function public.begin_project_discard(p_owner uuid,p_project uuid,p_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.projects;
begin
  p := inwu_private.storage_draft(p_owner,p_project);
  if p_revision is null or (p.revision <> p_revision and p.discard_revision is distinct from p_revision) then
    raise sqlstate 'IW409' using message = 'Revision conflict',
      detail = jsonb_build_object('reason','revision_conflict','current_revision',p.revision)::text;
  end if;
  if exists(select 1 from public.project_designs where project_id=p_project and lease_until > clock_timestamp()) then
    raise sqlstate 'IW409' using message = 'Design operation in progress';
  end if;
  if p.discard_revision is null then
    update public.projects set discard_revision=p_revision where id=p_project returning * into p;
  end if;
  return jsonb_build_object('revision',p.revision,'designs',coalesce(
    (select jsonb_agg(to_jsonb(d) order by d.id) from public.project_designs d where d.project_id=p_project),'[]'::jsonb));
end;
$$;

create function public.finish_project_discard(p_owner uuid,p_project uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.projects;
begin
  p := inwu_private.storage_draft(p_owner,p_project);
  if p.discard_revision is null or exists(
    select 1 from public.project_designs d where project_id=p_project and (
      upload_state <> 'deleted' or lease_token is not null or purge_after > clock_timestamp()
      or exists(select 1 from storage.objects o where o.bucket_id='inwu-project-designs' and o.name=d.object_path)
    )) then raise sqlstate 'IW409' using message = 'Storage cleanup incomplete'; end if;
  delete from public.project_designs where project_id=p_project;
  delete from public.projects where id=p_project;
  return jsonb_build_object('project_id',p_project,'deleted',true,'revision',p.revision);
end;
$$;

revoke all on function inwu_private.storage_draft(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.reserve_project_design(uuid,uuid,uuid,text,text,bigint,text),
  public.claim_project_design(uuid,uuid,uuid,text),
  public.finish_project_design(uuid,uuid,uuid,uuid,text),
  public.begin_project_discard(uuid,uuid,bigint),public.finish_project_discard(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.reserve_project_design(uuid,uuid,uuid,text,text,bigint,text),
  public.claim_project_design(uuid,uuid,uuid,text),
  public.finish_project_design(uuid,uuid,uuid,uuid,text),
  public.begin_project_discard(uuid,uuid,bigint),public.finish_project_discard(uuid,uuid) to service_role;
```

### 2. 20261220094100_inwu_design_download_only.sql

Ruta relativa: `supabase/migrations/20261220094100_inwu_design_download_only.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\migrations\20261220094100_inwu_design_download_only.sql`

```sql
-- Authenticated downloads use the user's JWT. Do not grant the SELECT
-- operation used to mint signed URLs with a client-selected expiry.
alter policy inwu_designs_read_validated on storage.objects
using (
  bucket_id = 'inwu-project-designs'
  and storage.allow_only_operation('storage.object.get_authenticated')
  and exists (
    select 1 from public.project_designs d
    where d.object_path = name and d.owner_id = (select auth.uid())
      and d.upload_state = 'ready'
  )
);
```

### 3. 20261220094200_inwu_design_discard_batches.sql

Ruta relativa: `supabase/migrations/20261220094200_inwu_design_discard_batches.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\migrations\20261220094200_inwu_design_discard_batches.sql`

```sql
-- Keep draft deletion resumable even after many replace/delete cycles. A
-- confirmed tombstone with no lease and no Storage row requires no further I/O.
create or replace function public.begin_project_discard(p_owner uuid,p_project uuid,p_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.projects; pending_count bigint; pending jsonb;
begin
  p := inwu_private.storage_draft(p_owner,p_project);
  if p_revision is null or (p.revision <> p_revision and p.discard_revision is distinct from p_revision) then
    raise sqlstate 'IW409' using message = 'Revision conflict',
      detail = jsonb_build_object('reason','revision_conflict','current_revision',p.revision)::text;
  end if;
  if exists(select 1 from public.project_designs where project_id=p_project and lease_until > clock_timestamp()) then
    raise sqlstate 'IW409' using message = 'Design operation in progress';
  end if;
  if p.discard_revision is null then
    update public.projects set discard_revision=p_revision where id=p_project returning * into p;
  end if;
  with outstanding as (
    select d.* from public.project_designs d where d.project_id=p_project and (
      d.upload_state <> 'deleted' or d.lease_token is not null or d.purge_after > clock_timestamp()
      or exists(select 1 from storage.objects o where o.bucket_id='inwu-project-designs' and o.name=d.object_path)
    )
  )
  select (select count(*) from outstanding),
    coalesce((select jsonb_agg(to_jsonb(next_design) order by next_design.id)
      from (select * from outstanding order by id limit 5) next_design),'[]'::jsonb)
  into pending_count,pending;
  return jsonb_build_object('revision',p.revision,'remaining',pending_count,'designs',pending);
end;
$$;
```

## Dependencias propias de migraciones anteriores

Los siguientes fragmentos reproducen las definiciones originales completas de las funciones y sus triggers o permisos pertinentes.

### 4. Esquema privado

La primera migración del bloque 4.4 crea funciones en este esquema preexistente.

Ruta relativa: `supabase/migrations/20261210164347_inwu_board.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\migrations\20261210164347_inwu_board.sql`

```sql
create schema inwu_private;
```

```sql
revoke all on schema inwu_private from public;
```

### 5. Incremento automático de la revisión del proyecto

Las RPC de Storage actualizan la fila de projects y dependen de este trigger para incrementar revision.

Ruta relativa: `supabase/migrations/20261220090000_inwu_project_persistence_schema.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\migrations\20261220090000_inwu_project_persistence_schema.sql`

```sql
create function inwu_private.bump_project_revision()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := greatest(clock_timestamp(), old.updated_at);
  return new;
end;
$$;
```

```sql
create trigger bump_project_revision
before update on public.projects
for each row execute function inwu_private.bump_project_revision();
```

### 6. Actualización automática de fechas en las relaciones

La actualización de project_designs ejecuta este trigger. Se incluye también el trigger hermano de project_members, que reutiliza la misma función.

Ruta relativa: `supabase/migrations/20261220090000_inwu_project_persistence_schema.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\migrations\20261220090000_inwu_project_persistence_schema.sql`

```sql
create function inwu_private.touch_project_relation()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at);
  return new;
end;
$$;
```

```sql
create trigger touch_project_design
before update on public.project_designs
for each row execute function inwu_private.touch_project_relation();
```

```sql
create trigger touch_project_member
before update on public.project_members
for each row execute function inwu_private.touch_project_relation();
```

Permisos de estas dos funciones auxiliares.

```sql
revoke all on function inwu_private.bump_project_revision(),
  inwu_private.touch_project_relation()
  from public, anon, authenticated, service_role;
```

### 7. RLS y permisos de lectura de project_designs

La política de descarga del bucket consulta los metadatos de project_designs bajo la identidad autenticada.

Ruta relativa: `supabase/migrations/20261220090000_inwu_project_persistence_schema.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\migrations\20261220090000_inwu_project_persistence_schema.sql`

```sql
alter table public.project_designs enable row level security;
```

```sql
revoke all on public.project_technologies, public.project_designs,
  public.project_members from public, anon, authenticated, service_role;
```

```sql
grant select on public.project_technologies, public.project_designs,
  public.project_members to authenticated;
```

```sql
create policy project_designs_read_own
  on public.project_designs for select to authenticated
  using (owner_id = (select auth.uid()));
```

### 8. Versión original de lock_project_draft y sus permisos

Esta definición precede al bloque 4.4. La primera migración reproducida arriba la reemplaza mediante CREATE OR REPLACE FUNCTION, conservando su firma y permisos.

Ruta relativa: `supabase/migrations/20261220093000_inwu_project_draft_rpcs.sql`

Ruta absoluta: `C:\Users\LENOVO\Downloads\SupabaseProject\supabase\migrations\20261220093000_inwu_project_draft_rpcs.sql`

```sql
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
```

```sql
revoke all on function
  inwu_private.validate_draft_information(text, text, text, integer),
  inwu_private.save_draft_relations(uuid, uuid, text[], jsonb),
  inwu_private.lock_project_draft(uuid, uuid, bigint)
  from public, anon, authenticated, service_role;
```

## Funciones proporcionadas por PostgreSQL y Supabase

Las migraciones también utilizan funciones de PostgreSQL y de Supabase, como `auth.uid()` y `storage.allow_only_operation(text)`. Sus implementaciones no forman parte de las migraciones propias del repositorio.

Las definiciones de `inwu_private.storage_draft` y de la versión actualizada de `inwu_private.lock_project_draft` están incluidas en la primera migración completa de este documento.
