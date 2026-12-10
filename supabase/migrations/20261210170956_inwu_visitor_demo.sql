alter table public.projects
  add column is_example boolean not null default false;

create unique index projects_one_example_per_owner_idx
on public.projects (owner_id) where is_example;

-- Runs on account creation only. Removing sample teammates never triggers a reseed.
create function inwu_private.seed_anonymous_team()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.workers (owner_id, name, skills)
  select new.id, sample.name, array[sample.skill]::public.skill[]
  from (values
    ('Alex', 'frontend'),
    ('Daniel', 'backend'),
    ('Sofía', 'ui_ux'),
    ('Miguel', 'database'),
    ('Valentina', 'qa'),
    ('Lucas', 'devops')
  ) as sample(name, skill)
  where not exists (select 1 from public.workers where owner_id = new.id);
  return new;
end;
$$;

revoke all on function inwu_private.seed_anonymous_team() from public, anon, authenticated;

create trigger inwu_seed_anonymous_team
after insert on auth.users
for each row when (new.is_anonymous is true)
execute function inwu_private.seed_anonymous_team();

grant update (name, skills), delete on public.workers to authenticated;

create policy workers_edit_own on public.workers for update to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));

create policy workers_remove_own on public.workers for delete to authenticated
using (owner_id = (select auth.uid()));

create function public.create_example_project()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_project_id uuid;
  v_board jsonb;
begin
  if v_owner is null then
    raise sqlstate 'IW404' using message = 'Sesión no disponible.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('inwu:' || v_owner::text, 0));

  select id into v_project_id from public.projects
  where owner_id = v_owner and is_example;
  if not found then
    v_board := public.create_interface_plan(v_owner, $plan$
    {
      "title": "Dashboard administrativo",
      "tasks": [
        {"ref":"layout","title":"Diseñar la estructura del dashboard","description":"Definir la navegación lateral, la jerarquía de indicadores y los estados de la tabla de pedidos.","required_skills":["ui_ux"],"depends_on":[]},
        {"ref":"schema","title":"Modelar pedidos y clientes","description":"Crear las relaciones y campos que alimentan las métricas de ventas y el listado de pedidos.","required_skills":["database"],"depends_on":[]},
        {"ref":"api","title":"Exponer métricas y pedidos recientes","description":"Consultar ventas, pedidos y clientes por período y devolver los últimos pedidos con su estado.","required_skills":["backend"],"depends_on":["schema"]},
        {"ref":"dashboard","title":"Implementar el dashboard","description":"Construir las tarjetas de indicadores, el gráfico de ventas y la tabla de pedidos con datos del servicio.","required_skills":["frontend"],"depends_on":["layout","api"]},
        {"ref":"delivery","title":"Configurar el entorno de pruebas","description":"Preparar el entorno de revisión y definir las variables para conectar el dashboard.","required_skills":["devops"],"depends_on":[]},
        {"ref":"checks","title":"Validar indicadores y estados de pedidos","description":"Comprobar los totales por período y los estados vacíos, de carga y de error.","required_skills":["qa"],"depends_on":["dashboard","delivery"]}
      ]
    }
    $plan$::jsonb);
    v_project_id := (v_board->'project'->>'id')::uuid;
    update public.projects set is_example = true where id = v_project_id;
  end if;

  return inwu_private.board(v_project_id);
end;
$$;

revoke all on function public.create_example_project() from public, anon, authenticated;
grant execute on function public.create_example_project() to authenticated;
