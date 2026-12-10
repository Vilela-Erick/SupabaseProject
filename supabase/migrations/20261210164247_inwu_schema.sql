create type public.skill as enum ('frontend', 'backend', 'ui_ux', 'database', 'qa', 'devops');
create type public.task_status as enum ('todo', 'in_progress', 'done');

create function public.valid_skills(p_skills public.skill[])
returns boolean
language sql immutable strict
set search_path = ''
as $$
  select cardinality(p_skills) > 0
    and cardinality(p_skills) = (select count(distinct value) from unnest(p_skills) as s(value))
    and array_ndims(p_skills) = 1;
$$;

create table public.workers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  skills public.skill[] not null check (public.valid_skills(skills)),
  created_at timestamptz not null default now()
);

create function public.trim_worker_name()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  new.name := regexp_replace(new.name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  return new;
end;
$$;

create trigger trim_worker_name before insert or update of name on public.workers
for each row execute function public.trim_worker_name();

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (title ~ '[^[:space:]]'),
  created_at timestamptz not null default now()
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null check (title ~ '[^[:space:]]'),
  description text not null check (description ~ '[^[:space:]]'),
  required_skills public.skill[] not null check (public.valid_skills(required_skills)),
  status public.task_status not null default 'todo',
  assignee_id uuid references public.workers(id) on delete set null,
  position integer not null check (position >= 0),
  created_at timestamptz not null default now(),
  unique (project_id, position),
  unique (project_id, id)
);

create table public.task_dependencies (
  project_id uuid not null,
  task_id uuid not null,
  depends_on_task_id uuid not null,
  primary key (task_id, depends_on_task_id),
  foreign key (project_id, task_id) references public.tasks(project_id, id) on delete cascade,
  foreign key (project_id, depends_on_task_id) references public.tasks(project_id, id) on delete cascade,
  check (task_id <> depends_on_task_id)
);

create function public.check_task_assignee()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  if new.assignee_id is not null and not exists (
    select 1 from public.projects as p
    join public.workers as w on w.owner_id = p.owner_id
    where p.id = new.project_id and w.id = new.assignee_id
  ) then
    raise check_violation using message = 'El trabajador debe pertenecer al propietario del proyecto.';
  end if;
  return new;
end;
$$;

create trigger check_task_assignee before insert or update of assignee_id, project_id on public.tasks
for each row execute function public.check_task_assignee();

create index workers_owner_order_idx on public.workers (owner_id, created_at, id);
create index projects_owner_order_idx on public.projects (owner_id, created_at desc, id);
create index tasks_assignee_idx on public.tasks (assignee_id) where assignee_id is not null;
create index task_dependencies_project_task_idx on public.task_dependencies (project_id, task_id);
create index task_dependencies_prerequisite_idx on public.task_dependencies (project_id, depends_on_task_id);

alter table public.workers enable row level security;
alter table public.projects enable row level security;
alter table public.tasks enable row level security;
alter table public.task_dependencies enable row level security;

revoke all on public.workers, public.projects, public.tasks, public.task_dependencies
  from public, anon, authenticated;
grant select on public.workers, public.projects, public.tasks, public.task_dependencies to authenticated;
grant insert (name, skills) on public.workers to authenticated;

create policy workers_read_own on public.workers for select to authenticated
using (owner_id = (select auth.uid()));
create policy workers_register_own on public.workers for insert to authenticated
with check (owner_id = (select auth.uid()));
create policy projects_read_own on public.projects for select to authenticated
using (owner_id = (select auth.uid()));
create policy tasks_read_own on public.tasks for select to authenticated
using (exists (select 1 from public.projects as p where p.id = tasks.project_id));
create policy task_dependencies_read_own on public.task_dependencies for select to authenticated
using (exists (select 1 from public.projects as p where p.id = task_dependencies.project_id));

-- The multipart Edge Function uses the image in memory. This private bucket
-- supports optional staging and is independent of plan creation.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inwu-images', 'inwu-images', false, 5242880, array['image/png', 'image/jpeg', 'image/webp']);

create policy inwu_images_insert_own on storage.objects for insert to authenticated
with check (
  bucket_id = 'inwu-images' and (storage.foldername(name))[1] = (select auth.uid())::text
  and owner_id = (select auth.uid())::text
);
create policy inwu_images_read_own on storage.objects for select to authenticated
using (
  bucket_id = 'inwu-images' and (storage.foldername(name))[1] = (select auth.uid())::text
  and owner_id = (select auth.uid())::text
);
create policy inwu_images_delete_own on storage.objects for delete to authenticated
using (
  bucket_id = 'inwu-images' and (storage.foldername(name))[1] = (select auth.uid())::text
  and owner_id = (select auth.uid())::text
);

alter publication supabase_realtime add table public.workers, public.projects, public.tasks, public.task_dependencies;
