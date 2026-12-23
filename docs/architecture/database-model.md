# InWU · Modelo entidad-relación verificado

> Evidencia histórica del esquema local anterior a las migraciones de planificación `20261222190000` y `20261222190100`. Los diagramas exportados conservan ese snapshot; las columnas `planning_token` y `planning_until` se incorporaron después. El modelo vigente está en [DATABASE.md](../DATABASE.md).

**Fecha de consulta** — 22 de diciembre de 2026  
**Origen** — PostgreSQL 17.12, contenedor local `supabase_db_inwu`, catálogo `pg_catalog`.  
**Rama** — `feat/project-persistence`.

Se consultaron metadatos con una transacción de solo lectura. El esquema público contiene **7 tablas, 63 columnas, 10 claves foráneas y 4 índices únicos independientes**. Se representa `auth.users.id` como referencia externa, sin consultar filas ni datos personales.

## Diagramas

- [Completo (SVG)](database-model-full.svg) · [PNG](database-model-full.png)
- [Portafolio (SVG)](database-model-portfolio.svg) · [PNG](database-model-portfolio.png)
- [Mermaid completo](database-model.mmd)

La versión completa muestra todas las columnas públicas, tipos, nulabilidad, PK/FK y grupos de unicidad. El diccionario reproduce las restricciones y los índices. La versión de portafolio conserva todas las entidades y relaciones, con atributos principales. `timestamptz` equivale a `timestamp with time zone`.

## Entidades y decisiones

| Entidad | Responsabilidad |
| --- | --- |
| `projects` | Borradores y planes, paso y revisión optimista. |
| `project_technologies` | Tecnologías del proyecto, únicas sin distinguir mayúsculas. |
| `project_designs` | Metadatos, ruta generada, SHA-256 y estado de archivos privados. |
| `project_members` | Perfil, habilidades y disponibilidad por proyecto, vínculo opcional al trabajador. |
| `workers` | Identidad y habilidades de trabajadores por propietario. |
| `tasks` | Tareas, requisitos, estados, orden y asignación opcional. |
| `task_dependencies` | Prerrequisitos entre tareas del mismo proyecto. |
| `auth.users` | Propietario externo, solo su PK `id`. |

## Relaciones y cardinalidades verificadas

La cardinalidad padre por hijo deriva de la nulabilidad de la FK (MATCH SIMPLE). El extremo hijo admite cero a muchas filas: ninguna tupla FK remitente tiene unicidad global. Los diseños admiten como máximo cinco activos mediante un índice único parcial; los registros históricos eliminados pueden ser más numerosos.

| Padre (columnas) | Hijo (columnas FK) | Padre por hijo | Hijos por padre | ON DELETE | Restricción |
| --- | --- | --- | --- | --- | --- |
| `public.projects (id, owner_id)` | `public.project_designs (project_id, owner_id)` | 1 | 0..N | `RESTRICT` | `project_designs_project_id_owner_id_fkey` |
| `public.projects (id, owner_id)` | `public.project_members (project_id, owner_id)` | 1 | 0..N | `CASCADE` | `project_members_project_id_owner_id_fkey` |
| `public.workers (id, owner_id)` | `public.project_members (worker_id, owner_id)` | 0..1 | 0..N | `SET NULL (worker_id)` | `project_members_worker_id_owner_id_fkey` |
| `public.projects (id, owner_id)` | `public.project_technologies (project_id, owner_id)` | 1 | 0..N | `CASCADE` | `project_technologies_project_id_owner_id_fkey` |
| `auth.users (id)` | `public.projects (owner_id)` | 1 | 0..N | `CASCADE` | `projects_owner_id_fkey` |
| `public.tasks (project_id, id)` | `public.task_dependencies (project_id, depends_on_task_id)` | 1 | 0..N | `CASCADE` | `task_dependencies_project_id_depends_on_task_id_fkey` |
| `public.tasks (project_id, id)` | `public.task_dependencies (project_id, task_id)` | 1 | 0..N | `CASCADE` | `task_dependencies_project_id_task_id_fkey` |
| `public.workers (id)` | `public.tasks (assignee_id)` | 0..1 | 0..N | `SET NULL` | `tasks_assignee_id_fkey` |
| `public.projects (id)` | `public.tasks (project_id)` | 1 | 0..N | `CASCADE` | `tasks_project_id_fkey` |
| `auth.users (id)` | `public.workers (owner_id)` | 1 | 0..N | `CASCADE` | `workers_owner_id_fkey` |

### Integridad y alcance

- Las FK compuestas de proyecto/propietario y trabajador/propietario garantizan pertenencia. `worker_id` es opcional; el borrado del trabajador solo limpia esa columna.
- `tasks.assignee_id` es una FK simple a `workers.id`. El trigger histórico `check_task_assignee` verifica que el responsable pertenezca al propietario del proyecto. No hay FK de asignación a `project_members`.
- `task_dependencies` contiene dos FK distintas a `tasks(project_id, id)`, para tarea y prerrequisito. No existe una FK directa a `projects`.
- `project_designs.object_path` es una columna generada única. La coincidencia con Storage privado es una asociación lógica coordinada por la Edge Function, sin FK física a `storage.objects`. El diagrama representa exclusivamente FK reales. La FK a proyectos aplica RESTRICT para preservar metadatos hasta limpiar los archivos.
- Las revisiones incrementales, `discard_revision`, los estados de diseño y leases coordinan la recuperación de operaciones. Los proyectos anteriores permanecen compatibles.
- Las siete tablas públicas tienen RLS habilitada. La unicidad parcial y por expresiones se lista separadamente de los constraints globales.

## Enumeraciones

- `skill` — `frontend`, `backend`, `ui_ux`, `database`, `qa`, `devops`.
- `task_status` — `todo`, `in_progress`, `done`.

## Diccionario de datos completo

### public.project_designs

| Columna | Tipo PostgreSQL | Nulable | Claves | Default / expresión generada |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | No | PK | `gen_random_uuid()` |
| `project_id` | `uuid` | No | FK | `—` |
| `owner_id` | `uuid` | No | FK | `—` |
| `upload_request_id` | `uuid` | No | — | `gen_random_uuid()` |
| `position` | `smallint` | No | — | `—` |
| `original_name` | `text` | No | — | `—` |
| `content_type` | `text` | No | — | `—` |
| `byte_size` | `bigint` | No | — | `—` |
| `sha256` | `text` | No | — | `—` |
| `object_path` | `text` | No | UK, G | `GENERATED ALWAYS AS ((((((owner_id)::text \|\| '/'::text) \|\| (project_id)::text) \|\| '/'::text) \|\| (id)::text) \|\| CASE content_type     WHEN 'image/png'::text THEN '.png'::text     WHEN 'image/jpeg'::text THEN '.jpg'::text     WHEN 'image/webp'::text THEN '.webp'::text     ELSE ''::text END)` |
| `upload_state` | `text` | No | — | `'pending'::text` |
| `created_at` | `timestamp with time zone` | No | — | `now()` |
| `updated_at` | `timestamp with time zone` | No | — | `now()` |
| `confirmed_at` | `timestamp with time zone` | Sí | — | `—` |
| `deleted_at` | `timestamp with time zone` | Sí | — | `—` |
| `reservation_expires_at` | `timestamp with time zone` | No | — | `(now() + '00:30:00'::interval)` |
| `lease_token` | `uuid` | Sí | — | `—` |
| `lease_until` | `timestamp with time zone` | Sí | — | `—` |
| `lease_kind` | `text` | Sí | — | `—` |
| `purge_after` | `timestamp with time zone` | Sí | — | `—` |

**Restricciones del catálogo**

| Nombre | Definición PostgreSQL |
| --- | --- |
| `project_design_lease_complete` | `CHECK (lease_token IS NULL AND lease_until IS NULL AND lease_kind IS NULL OR lease_token IS NOT NULL AND lease_until IS NOT NULL AND lease_kind IS NOT NULL)` |
| `project_designs_byte_size_check` | `CHECK (byte_size >= 1 AND byte_size <= 5242880)` |
| `project_designs_check` | `CHECK (upload_state <> 'pending'::text OR confirmed_at IS NULL)` |
| `project_designs_check1` | `CHECK (upload_state <> 'ready'::text OR confirmed_at IS NOT NULL)` |
| `project_designs_check2` | `CHECK ((upload_state = 'deleted'::text) = (deleted_at IS NOT NULL))` |
| `project_designs_content_type_check` | `CHECK (content_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text]))` |
| `project_designs_lease_kind_check` | `CHECK (lease_kind = ANY (ARRAY['upload'::text, 'reconcile'::text, 'delete'::text]))` |
| `project_designs_original_name_check` | `CHECK (char_length(btrim(original_name)) >= 1 AND char_length(btrim(original_name)) <= 255)` |
| `project_designs_position_check` | `CHECK ("position" >= 0 AND "position" <= 4)` |
| `project_designs_sha256_check` | `CHECK (sha256 ~ '^[0-9a-f]{64}$'::text)` |
| `project_designs_upload_state_check` | `CHECK (upload_state = ANY (ARRAY['pending'::text, 'ready'::text, 'deleting'::text, 'deleted'::text]))` |
| `project_designs_project_id_owner_id_fkey` | `FOREIGN KEY (project_id, owner_id) REFERENCES projects(id, owner_id) ON DELETE RESTRICT` |
| `project_designs_pkey` | `PRIMARY KEY (id)` |
| `project_designs_object_path_key` | `UNIQUE (object_path)` |
| `project_designs_project_id_upload_request_id_key` | `UNIQUE (project_id, upload_request_id)` |

**Índices únicos independientes**

- `CREATE UNIQUE INDEX project_designs_active_position_unique ON public.project_designs USING btree (project_id, "position") WHERE (upload_state <> 'deleted'::text)`

### public.project_members

| Columna | Tipo PostgreSQL | Nulable | Claves | Default / expresión generada |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | No | PK | `gen_random_uuid()` |
| `project_id` | `uuid` | No | FK | `—` |
| `owner_id` | `uuid` | No | FK | `—` |
| `worker_id` | `uuid` | Sí | FK | `—` |
| `name` | `text` | No | — | `—` |
| `skills` | `skill[]` | No | — | `—` |
| `availability_hours` | `smallint` | No | — | `—` |
| `created_at` | `timestamp with time zone` | No | — | `now()` |
| `updated_at` | `timestamp with time zone` | No | — | `now()` |

**Restricciones del catálogo**

| Nombre | Definición PostgreSQL |
| --- | --- |
| `project_members_availability_hours_check` | `CHECK (availability_hours >= 0 AND availability_hours <= 168)` |
| `project_members_name_check` | `CHECK (name = btrim(name) AND char_length(name) >= 1 AND char_length(name) <= 100)` |
| `project_members_skills_check` | `CHECK (valid_skills(skills))` |
| `project_members_project_id_owner_id_fkey` | `FOREIGN KEY (project_id, owner_id) REFERENCES projects(id, owner_id) ON DELETE CASCADE` |
| `project_members_worker_id_owner_id_fkey` | `FOREIGN KEY (worker_id, owner_id) REFERENCES workers(id, owner_id) ON DELETE SET NULL (worker_id)` |
| `project_members_pkey` | `PRIMARY KEY (id)` |
| `project_members_project_id_worker_id_key` | `UNIQUE (project_id, worker_id)` |

### public.project_technologies

| Columna | Tipo PostgreSQL | Nulable | Claves | Default / expresión generada |
| --- | --- | --- | --- | --- |
| `project_id` | `uuid` | No | PK, FK | `—` |
| `owner_id` | `uuid` | No | FK | `—` |
| `name` | `text` | No | PK | `—` |
| `created_at` | `timestamp with time zone` | No | — | `now()` |

**Restricciones del catálogo**

| Nombre | Definición PostgreSQL |
| --- | --- |
| `project_technologies_name_check` | `CHECK (name = btrim(name) AND char_length(name) >= 1 AND char_length(name) <= 50)` |
| `project_technologies_project_id_owner_id_fkey` | `FOREIGN KEY (project_id, owner_id) REFERENCES projects(id, owner_id) ON DELETE CASCADE` |
| `project_technologies_pkey` | `PRIMARY KEY (project_id, name)` |

**Índices únicos independientes**

- `CREATE UNIQUE INDEX project_technology_normalized_unique ON public.project_technologies USING btree (project_id, lower(name))`

### public.projects

| Columna | Tipo PostgreSQL | Nulable | Claves | Default / expresión generada |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | No | PK | `gen_random_uuid()` |
| `owner_id` | `uuid` | No | FK | `—` |
| `title` | `text` | No | — | `—` |
| `created_at` | `timestamp with time zone` | No | — | `now()` |
| `is_example` | `boolean` | No | — | `false` |
| `description` | `text` | Sí | — | `—` |
| `objective` | `text` | Sí | — | `—` |
| `planning_state` | `text` | No | — | `'planned'::text` |
| `wizard_step` | `smallint` | No | — | `1` |
| `draft_request_id` | `uuid` | Sí | — | `—` |
| `updated_at` | `timestamp with time zone` | No | — | `now()` |
| `revision` | `bigint` | No | — | `1` |
| `discard_revision` | `bigint` | Sí | — | `—` |

**Restricciones del catálogo**

| Nombre | Definición PostgreSQL |
| --- | --- |
| `projects_description_check` | `CHECK (char_length(description) <= 2000)` |
| `projects_discard_revision_check` | `CHECK (discard_revision > 0)` |
| `projects_draft_title_length` | `CHECK (planning_state = 'planned'::text OR char_length(btrim(title)) >= 1 AND char_length(btrim(title)) <= 100)` |
| `projects_example_is_planned` | `CHECK (NOT is_example OR planning_state = 'planned'::text)` |
| `projects_objective_check` | `CHECK (char_length(objective) <= 2000)` |
| `projects_planning_state_check` | `CHECK (planning_state = ANY (ARRAY['draft'::text, 'planning'::text, 'planned'::text]))` |
| `projects_revision_check` | `CHECK (revision > 0)` |
| `projects_title_check` | `CHECK (title ~ '[^[:space:]]'::text)` |
| `projects_wizard_step_check` | `CHECK (wizard_step >= 1 AND wizard_step <= 4)` |
| `projects_owner_id_fkey` | `FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE` |
| `projects_pkey` | `PRIMARY KEY (id)` |
| `projects_id_owner_unique` | `UNIQUE (id, owner_id)` |

**Índices únicos independientes**

- `CREATE UNIQUE INDEX projects_draft_request_unique ON public.projects USING btree (owner_id, draft_request_id) WHERE (draft_request_id IS NOT NULL)`
- `CREATE UNIQUE INDEX projects_one_example_per_owner_idx ON public.projects USING btree (owner_id) WHERE is_example`

### public.task_dependencies

| Columna | Tipo PostgreSQL | Nulable | Claves | Default / expresión generada |
| --- | --- | --- | --- | --- |
| `project_id` | `uuid` | No | FK | `—` |
| `task_id` | `uuid` | No | PK, FK | `—` |
| `depends_on_task_id` | `uuid` | No | PK, FK | `—` |

**Restricciones del catálogo**

| Nombre | Definición PostgreSQL |
| --- | --- |
| `task_dependencies_check` | `CHECK (task_id <> depends_on_task_id)` |
| `task_dependencies_project_id_depends_on_task_id_fkey` | `FOREIGN KEY (project_id, depends_on_task_id) REFERENCES tasks(project_id, id) ON DELETE CASCADE` |
| `task_dependencies_project_id_task_id_fkey` | `FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id) ON DELETE CASCADE` |
| `task_dependencies_pkey` | `PRIMARY KEY (task_id, depends_on_task_id)` |

### public.tasks

| Columna | Tipo PostgreSQL | Nulable | Claves | Default / expresión generada |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | No | PK | `gen_random_uuid()` |
| `project_id` | `uuid` | No | FK | `—` |
| `title` | `text` | No | — | `—` |
| `description` | `text` | No | — | `—` |
| `required_skills` | `skill[]` | No | — | `—` |
| `status` | `task_status` | No | — | `'todo'::task_status` |
| `assignee_id` | `uuid` | Sí | FK | `—` |
| `position` | `integer` | No | — | `—` |
| `created_at` | `timestamp with time zone` | No | — | `now()` |

**Restricciones del catálogo**

| Nombre | Definición PostgreSQL |
| --- | --- |
| `tasks_description_check` | `CHECK (description ~ '[^[:space:]]'::text)` |
| `tasks_position_check` | `CHECK ("position" >= 0)` |
| `tasks_required_skills_check` | `CHECK (valid_skills(required_skills))` |
| `tasks_title_check` | `CHECK (title ~ '[^[:space:]]'::text)` |
| `tasks_assignee_id_fkey` | `FOREIGN KEY (assignee_id) REFERENCES workers(id) ON DELETE SET NULL` |
| `tasks_project_id_fkey` | `FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE` |
| `tasks_pkey` | `PRIMARY KEY (id)` |
| `tasks_project_id_id_key` | `UNIQUE (project_id, id)` |
| `tasks_project_id_position_key` | `UNIQUE (project_id, "position")` |

### public.workers

| Columna | Tipo PostgreSQL | Nulable | Claves | Default / expresión generada |
| --- | --- | --- | --- | --- |
| `id` | `uuid` | No | PK | `gen_random_uuid()` |
| `owner_id` | `uuid` | No | FK | `auth.uid()` |
| `name` | `text` | No | — | `—` |
| `skills` | `skill[]` | No | — | `—` |
| `created_at` | `timestamp with time zone` | No | — | `now()` |

**Restricciones del catálogo**

| Nombre | Definición PostgreSQL |
| --- | --- |
| `workers_name_check` | `CHECK (char_length(name) >= 1 AND char_length(name) <= 100)` |
| `workers_skills_check` | `CHECK (valid_skills(skills))` |
| `workers_owner_id_fkey` | `FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE` |
| `workers_pkey` | `PRIMARY KEY (id)` |
| `workers_id_owner_unique` | `UNIQUE (id, owner_id)` |

### auth.users (referencia externa)

| Columna | Tipo | Nulable | Clave |
| --- | --- | --- | --- |
| `id` | `uuid` | No | PK |

## Contraste con migraciones

El historial de PostgreSQL local y el análisis estático coinciden en las nueve versiones, las siete tablas, los nombres/orden/tipos/nulabilidad de las 63 columnas, las PK/UQ de tabla, las 10 FK con sus referentes y acciones de borrado y los nombres de los cuatro índices únicos independientes. Las definiciones de checks e índices del diccionario proceden directamente del catálogo.

| Migración | Aporte |
| --- | --- |
| `20261210164247_inwu_schema.sql` | Esquema histórico, cuatro tablas, enums y relaciones. |
| `20261210164347_inwu_board.sql` | RPC de tablero y asignación, esquema privado. |
| `20261210170956_inwu_visitor_demo.sql` | is_example, unicidad parcial y demo. |
| `20261220090000_inwu_project_persistence_schema.sql` | Borradores, revisiones, tres relaciones nuevas y FK compuestas. |
| `20261220093000_inwu_project_draft_rpcs.sql` | RPC de borradores. |
| `20261220093100_inwu_draft_worker_unlink_revision.sql` | Revisión por desvinculación de trabajador. |
| `20261220094000_inwu_project_design_storage.sql` | Storage privado, discard_revision, leases y recuperación. |
| `20261220094100_inwu_design_download_only.sql` | Política de descarga privada autenticada. |
| `20261220094200_inwu_design_discard_batches.sql` | Descarte por lotes. |

## Método de verificación

Consulta en `BEGIN READ ONLY` y `ROLLBACK` sobre `pg_class`, `pg_namespace`, `pg_attribute`, `pg_attrdef`, `pg_constraint`, `pg_index`, `pg_enum` y `supabase_migrations.schema_migrations`. Las fuentes se distribuyen con InWU (Space Grotesk, IBM Plex Sans y IBM Plex Mono). El SVG completo y el Mermaid incluyen las columnas del catálogo. El PNG de cada versión se renderiza del mismo SVG.

## Verificación visual y de exportación

- SVG completo / PNG: 2580 × 1515 px, 63 columnas públicas y una referencia externa.
- SVG portafolio / PNG: 2100 × 1220 px, atributos seleccionados de las mismas siete tablas y referencia externa.
- Ambos contienen las 10 FK del catálogo. Se comprobó cada extremo de relación y que las rutas no atraviesan el interior de entidades. La auditoría de cajas de texto de Chromium verificó 309 textos en la versión completa y 182 en la versión de portafolio, sin superposiciones ni recortes. Los PNG se revisaron visualmente, incluida la leyenda inferior.
