# Creación de proyectos · InWU 2.0

> Registro histórico de la fase 3 y su propuesta de persistencia. El MVP incorpora ya el asistente persistente, el Storage privado y la generación sobre diseños confirmados. Para el funcionamiento actual, consulta [ARCHITECTURE.md](ARCHITECTURE.md), [DATABASE.md](DATABASE.md) y [DRAFT_RPC.md](DRAFT_RPC.md).

## Alcance implementado

La ruta `#/analizar` abre el asistente de cuatro pasos. `#/analizar/imagen` conserva el análisis funcional de una captura y el acceso a la demo; las rutas de diseños de ejemplo siguen operativas.

| Paso | Datos y validaciones |
| --- | --- |
| 01 · Información | Nombre obligatorio de hasta 100 caracteres, descripción y objetivo opcionales de hasta 2.000 caracteres, selección múltiple de tecnologías y nombres personalizados de hasta 50 caracteres, sin duplicados por mayúsculas. |
| 02 · Diseños | De una a cinco imágenes PNG, JPEG o WebP. Cada archivo debe tener contenido y un máximo de 5 MiB. Los archivos válidos se conservan incluso si otros de la selección son rechazados. Se evita volver a incluir el mismo archivo según nombre, tamaño, MIME y fecha de modificación. |
| 03 · Equipo | Incorporación de trabajadores registrados y nuevos integrantes del borrador. Cada integrante requiere un nombre de 1 a 100 caracteres, al menos una habilidad del catálogo existente y disponibilidad entera entre 0 y 168 horas semanales. La disponibilidad inicial es de 40 horas. Un trabajador existente solo puede reutilizarse una vez. Se admite un equipo todavía vacío. |
| 04 · Revisión | Resumen de datos y accesos de edición por sección, con validación final de los tres pasos. |

`ProjectDraft` es un estado de React local al asistente. Los archivos permanecen como objetos `File` y las previsualizaciones utilizan URLs de objeto de vida limitada. Las ediciones de integrantes reutilizados modifican sus datos en el borrador; el registro general de trabajadores se gestiona en Equipo. El borrador se conserva entre los pasos durante la sesión del componente. Salir de la ruta o recargar la página termina esa sesión de edición.

### Generación disponible

La Edge Function vigente acepta un solo campo multipart `image` y crea su propio proyecto con el título devuelto por Gemini. Con Supabase configurado y exactamente una imagen, la acción «Generar planificación» llama a ese flujo real y guarda la miniatura local existente. La revisión informa que la descripción, el objetivo, las tecnologías, la selección del equipo y las horas de disponibilidad aún requieren persistencia e integración con la planificación. La asignación sigue utilizando los trabajadores registrados.

Con varias imágenes o en modo local, la acción de generación queda deshabilitada y el flujo anterior y la demo se ofrecen mediante un enlace. La demo conserva su proyecto de ejemplo y sus datos independientes.

## Propuesta de migración futura

**Estado: esquema y RPC de borradores implementados.** Los bloques SQL siguientes conservan la propuesta original de la fase 3 como referencia de diseño. El esquema aplicado está en `20261220090000_inwu_project_persistence_schema.sql`, y las RPC de persistencia se describen en [DRAFT_RPC.md](DRAFT_RPC.md). Véase [DATABASE.md](DATABASE.md) y [ARCHITECTURE.md](ARCHITECTURE.md) para sus decisiones actualizadas. El almacenamiento remoto y la integración frontend se mantienen pendientes para los siguientes bloques.

### Modelo relacional

Se propone extender `projects` y asociar las tablas nuevas mediante claves de propietario y proyecto. Los proyectos anteriores quedan con estado `planned` y metadatos opcionales. El proyecto en estado `draft` ya dispone de identificador para reservar las rutas de sus archivos. Una nueva operación de lectura deberá distinguir borradores de tableros planificados para que la biblioteca pueda abrir el asistente en lugar del Kanban cuando corresponda.

```sql
alter table public.projects
  add column description text check (char_length(description) <= 2000),
  add column objective text check (char_length(objective) <= 2000),
  add column planning_state text not null default 'planned'
    check (planning_state in ('draft', 'planning', 'planned')),
  add constraint projects_id_owner_unique unique (id, owner_id);

alter table public.workers
  add constraint workers_id_owner_unique unique (id, owner_id);

create table public.project_technologies (
  project_id uuid not null,
  owner_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 50),
  primary key (project_id, name),
  foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete cascade
);
create unique index project_technology_normalized_unique
  on public.project_technologies (project_id, lower(btrim(name)));

create table public.project_designs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  owner_id uuid not null,
  position integer not null check (position between 0 and 4),
  original_name text not null,
  content_type text not null check (
    content_type in ('image/png', 'image/jpeg', 'image/webp')
  ),
  byte_size bigint not null check (byte_size between 1 and 5242880),
  object_path text not null unique,
  upload_state text not null default 'pending'
    check (upload_state in ('pending', 'ready', 'deleting')),
  created_at timestamptz not null default now(),
  unique (project_id, position),
  foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete cascade
);

create table public.project_members (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  owner_id uuid not null,
  worker_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  skills public.skill[] not null check (public.valid_skills(skills)),
  availability_hours integer not null check (availability_hours between 0 and 168),
  created_at timestamptz not null default now(),
  unique (project_id, worker_id),
  foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete cascade,
  foreign key (worker_id, owner_id)
    references public.workers(id, owner_id) on delete set null (worker_id)
);

create index project_technologies_owner_idx
  on public.project_technologies(owner_id);
create index project_designs_owner_idx
  on public.project_designs(owner_id);
create index project_members_owner_idx
  on public.project_members(owner_id);
create index project_members_worker_idx
  on public.project_members(worker_id) where worker_id is not null;
```

La relación compuesta impide asociar trabajadores de otra cuenta a un proyecto. Los integrantes pueden tener un perfil de habilidades y disponibilidad específico del proyecto. Un integrante nuevo mantiene `worker_id = null` hasta que la futura operación de confirmación decida si registra un trabajador en el espacio de trabajo. Los nombres de tecnologías se recortan en la operación de escritura. Los límites de las posiciones de diseño y su unicidad permiten como máximo cinco filas por proyecto.

### Acceso a las tablas

Las tablas públicas nuevas tendrán RLS habilitado y permisos explícitos. El modelo vigente de propietario de proyecto y sesión anónima autenticada se mantiene. Las mutaciones del borrador se realizan mediante una futura RPC transaccional que valida `auth.uid()`, comprueba el estado del proyecto y aplica los cambios conjuntamente. La generación del plan y la edición de estado de planificación quedan reservadas a operaciones de servidor. Las tablas nuevas pueden conceder lectura al propietario con las políticas siguientes:

```sql
alter table public.project_technologies enable row level security;
alter table public.project_designs enable row level security;
alter table public.project_members enable row level security;

revoke all on public.project_technologies, public.project_designs,
  public.project_members from public, anon, authenticated;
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
```

Las RPC futuras tendrán permisos de ejecución explícitos, propietario controlado, `search_path` vacío y nombres de esquema calificados si necesitan `security definer`. Las comprobaciones de autorización serán internas a la operación. Se revisará la política existente de lectura de `projects` para contemplar los borradores.

### Supabase Storage

El repositorio ya define un bucket privado `inwu-images` de 5 MiB, con políticas por carpeta de propietario, utilizado como almacenamiento opcional. El análisis actual recibe y procesa la imagen en memoria. Se recomienda crear un bucket privado específico `inwu-project-designs` con las mismas restricciones de MIME y tamaño, para aplicar reglas de acceso más estrictas basadas en el proyecto y la fila de diseño sin interferir con el bucket anterior.

La ruta de cada objeto será `{owner_id}/{project_id}/{design_id}.{extension}`. El servidor reserva el identificador y la ruta con la extensión correspondiente al MIME validado. El cliente realiza la carga autenticada con `upsert: false`. El nombre original queda en la tabla. Las URLs públicas quedan excluidas del modelo de acceso y las previsualizaciones remotas se obtienen con descarga autenticada o mediante URLs firmadas de duración corta para los diseños autorizados.

Ejemplo propuesto de políticas para el nuevo bucket:

```sql
insert into storage.buckets
  (id, name, public, file_size_limit, allowed_mime_types)
values ('inwu-project-designs', 'inwu-project-designs', false, 5242880,
        array['image/png', 'image/jpeg', 'image/webp']);

create policy project_design_upload
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'inwu-project-designs'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and owner_id = (select auth.uid())::text
    and exists (
      select 1 from public.project_designs d
      join public.projects p on (p.id, p.owner_id) = (d.project_id, d.owner_id)
      where d.object_path = storage.objects.name
        and d.owner_id = (select auth.uid())
        and (storage.foldername(storage.objects.name))[2] = d.project_id::text
        and d.upload_state = 'pending'
        and p.planning_state = 'draft'
    )
  );

create policy project_design_read
  on storage.objects for select to authenticated
  using (
    bucket_id = 'inwu-project-designs'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and owner_id = (select auth.uid())::text
    and exists (
      select 1 from public.project_designs d
      where d.object_path = storage.objects.name
        and d.owner_id = (select auth.uid())
        and (storage.foldername(storage.objects.name))[2] = d.project_id::text
        and d.upload_state in ('ready', 'pending', 'deleting')
    )
  );

create policy project_design_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'inwu-project-designs'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and owner_id = (select auth.uid())::text
    and exists (
      select 1 from public.project_designs d
      join public.projects p on (p.id, p.owner_id) = (d.project_id, d.owner_id)
      where d.object_path = storage.objects.name
        and d.owner_id = (select auth.uid())
        and (storage.foldername(storage.objects.name))[2] = d.project_id::text
        and d.upload_state = 'deleting'
        and p.planning_state = 'draft'
    )
  );
```

### Secuencia de persistencia e integración

1. Una futura RPC crea o actualiza el borrador y devuelve su UUID, los integrantes, tecnologías y reservas de diseños. Valida los límites y propietarios de forma transaccional y serializa las actualizaciones concurrentes del proyecto.
2. El cliente carga cada archivo reservado en Storage. En caso de fallo conserva la reserva `pending` para permitir el reintento.
3. Una operación de confirmación comprueba la existencia, tamaño, contenido y MIME real de los objetos y marca los diseños como `ready`. Para eliminar un diseño se marca primero `deleting`, se elimina el objeto mediante Storage API y después se elimina su fila. Los borradores incompletos se limpian mediante una operación de servidor que borra los objetos antes de eliminar el proyecto.
4. La nueva confirmación de planificación bloquea el borrador, verifica entre uno y cinco diseños `ready` y guarda una versión consistente de metadatos e integrantes. El servidor obtiene las imágenes desde el bucket privado y, tras acordar y versionar el contrato de Gemini, analiza las imágenes de forma conjunta. El resultado y las tareas deben persistirse en el proyecto reservado de forma idempotente; un error de generación devuelve el borrador a un estado recuperable.
5. Una fase posterior adaptará la asignación al equipo y a la disponibilidad del proyecto. El contrato multipart actual y `create_interface_plan` siguen siendo necesarios para el análisis de una imagen y los proyectos de ejemplo.

Antes de aplicar la propuesta se deben probar el acceso con dos propietarios distintos y una sesión sin autenticar, rutas de Storage cruzadas, límites de archivos, fallos parciales de carga, eliminación y reintentos de generación, además de la convivencia con proyectos anteriores.

Referencias oficiales consultadas:

- [Row Level Security en Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Control de acceso en Storage](https://supabase.com/docs/guides/storage/security/access-control)
- [Buckets privados y restricciones de carga](https://supabase.com/docs/guides/storage/buckets/fundamentals)

## Validaciones de frontend

`npm run test:frontend` ejecuta las pruebas de nombre, tecnologías, tipos y tamaños de archivo, selección acumulada, duplicados, límites, habilidades y disponibilidad. El asistente usa las mismas funciones de validación probadas.
