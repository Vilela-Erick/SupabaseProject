-- Add draft metadata while preserving projects created by the existing plan RPCs.
alter table public.projects
  add column description text check (char_length(description) <= 2000),
  add column objective text check (char_length(objective) <= 2000),
  add column planning_state text not null default 'planned'
    check (planning_state in ('draft', 'planning', 'planned')),
  add column wizard_step smallint not null default 1 check (wizard_step between 1 and 4),
  add column draft_request_id uuid,
  add column updated_at timestamptz,
  add column revision bigint not null default 1 check (revision > 0),
  add constraint projects_id_owner_unique unique (id, owner_id),
  add constraint projects_draft_title_length
    check (planning_state = 'planned' or char_length(btrim(title)) between 1 and 100),
  add constraint projects_example_is_planned
    check (not is_example or planning_state = 'planned');

update public.projects set updated_at = created_at;
alter table public.projects
  alter column updated_at set default now(),
  alter column updated_at set not null;

create unique index projects_draft_request_unique
  on public.projects (owner_id, draft_request_id) where draft_request_id is not null;
create index projects_owner_state_updated_idx
  on public.projects (owner_id, planning_state, updated_at desc);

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

create trigger bump_project_revision
before update on public.projects
for each row execute function inwu_private.bump_project_revision();

alter table public.workers
  add constraint workers_id_owner_unique unique (id, owner_id);

create table public.project_technologies (
  project_id uuid not null,
  owner_id uuid not null,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 50),
  created_at timestamptz not null default now(),
  primary key (project_id, name),
  foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete cascade
);

create unique index project_technology_normalized_unique
  on public.project_technologies (project_id, lower(name));
create index project_technologies_owner_idx
  on public.project_technologies (owner_id);

create table public.project_designs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  owner_id uuid not null,
  upload_request_id uuid not null default gen_random_uuid(),
  position smallint not null check (position between 0 and 4),
  original_name text not null check (char_length(btrim(original_name)) between 1 and 255),
  content_type text not null check (content_type in ('image/png', 'image/jpeg', 'image/webp')),
  byte_size bigint not null check (byte_size between 1 and 5242880),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  object_path text generated always as (
    owner_id::text || '/' || project_id::text || '/' || id::text ||
    case content_type
      when 'image/png' then '.png'
      when 'image/jpeg' then '.jpg'
      when 'image/webp' then '.webp'
      else ''
    end
  ) stored not null unique,
  upload_state text not null default 'pending'
    check (upload_state in ('pending', 'ready', 'deleting', 'deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz,
  deleted_at timestamptz,
  unique (project_id, upload_request_id),
  -- Pending, ready and deleting reservations occupy a slot. Retain deleted paths
  -- as tombstones until the future Storage reconciliation confirms safe removal.
  check (upload_state <> 'pending' or confirmed_at is null),
  check (upload_state <> 'ready' or confirmed_at is not null),
  check ((upload_state = 'deleted') = (deleted_at is not null)),
  -- A project must not disappear before its private Storage objects are removed.
  foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete restrict
);

create unique index project_designs_active_position_unique
  on public.project_designs (project_id, position) where upload_state <> 'deleted';
create index project_designs_owner_idx
  on public.project_designs (owner_id);
create index project_designs_recovery_idx
  on public.project_designs (upload_state, updated_at) where upload_state <> 'ready';

create table public.project_members (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  owner_id uuid not null,
  worker_id uuid,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 100),
  skills public.skill[] not null check (public.valid_skills(skills)),
  availability_hours smallint not null check (availability_hours between 0 and 168),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, worker_id),
  foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete cascade,
  -- A deleted worker loses their link, while the project's member snapshot remains.
  foreign key (worker_id, owner_id)
    references public.workers(id, owner_id) on delete set null (worker_id)
);

create index project_members_owner_idx
  on public.project_members (owner_id);
create index project_members_worker_idx
  on public.project_members (worker_id) where worker_id is not null;

create function inwu_private.touch_project_relation()
returns trigger language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at);
  return new;
end;
$$;

create trigger touch_project_design
before update on public.project_designs
for each row execute function inwu_private.touch_project_relation();

create trigger touch_project_member
before update on public.project_members
for each row execute function inwu_private.touch_project_relation();

revoke all on function inwu_private.bump_project_revision(),
  inwu_private.touch_project_relation()
  from public, anon, authenticated, service_role;

alter table public.project_technologies enable row level security;
alter table public.project_designs enable row level security;
alter table public.project_members enable row level security;

-- Expose only owner-scoped reads. Future validated RPCs will perform all writes.
revoke all on public.project_technologies, public.project_designs,
  public.project_members from public, anon, authenticated, service_role;
grant select on public.project_technologies, public.project_designs,
  public.project_members to authenticated;

create policy project_technologies_read_own
  on public.project_technologies for select to authenticated
  using (owner_id = (select auth.uid()));

create policy project_designs_read_own
  on public.project_designs for select to authenticated
  using (owner_id = (select auth.uid()));

create policy project_members_read_own
  on public.project_members for select to authenticated
  using (owner_id = (select auth.uid()));
