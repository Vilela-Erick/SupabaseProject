# Modelo relacional · InWU 2.0

La migración `20261220090000_inwu_project_persistence_schema.sql` añade deltas al esquema existente. Las tres migraciones históricas conservan su contenido. El esquema permite representar borradores antes de que se generen tareas, y mantiene las filas existentes con su estado planificado.

## Diagrama entidad-relación

```mermaid
erDiagram
    AUTH_USERS ||--o{ PROJECTS : propietario
    AUTH_USERS ||--o{ WORKERS : propietario
    PROJECTS ||--o{ PROJECT_TECHNOLOGIES : tecnologias
    PROJECTS ||--o{ PROJECT_DESIGNS : disenos
    PROJECTS ||--o{ PROJECT_MEMBERS : equipo
    WORKERS o|--o{ PROJECT_MEMBERS : identidad
    PROJECTS ||--o{ TASKS : tareas
    WORKERS o|--o{ TASKS : responsable
    TASKS ||--o{ TASK_DEPENDENCIES : tarea
    TASKS ||--o{ TASK_DEPENDENCIES : requisito

    PROJECTS {
        uuid id PK
        uuid owner_id FK
        text title
        text description
        text objective
        text planning_state
        smallint wizard_step
        uuid draft_request_id
        bigint revision
        timestamptz updated_at
    }
    PROJECT_TECHNOLOGIES {
        uuid project_id PK, FK
        uuid owner_id FK
        text name PK
        timestamptz created_at
    }
    PROJECT_DESIGNS {
        uuid id PK
        uuid project_id FK
        uuid owner_id FK
        uuid upload_request_id
        smallint position
        text content_type
        bigint byte_size
        text sha256
        text object_path UK
        text upload_state
        timestamptz confirmed_at
        timestamptz deleted_at
    }
    PROJECT_MEMBERS {
        uuid id PK
        uuid project_id FK
        uuid owner_id FK
        uuid worker_id FK
        text name
        skill_array skills
        smallint availability_hours
    }
    WORKERS {
        uuid id PK
        uuid owner_id FK
        text name
        skill_array skills
    }
    TASKS {
        uuid id PK
        uuid project_id FK
        uuid assignee_id FK
        task_status status
    }
```

## Proyectos

| Campo nuevo | Regla |
| --- | --- |
| `description`, `objective` | Opcionales, hasta 2.000 caracteres cada uno. |
| `planning_state` | `draft`, `planning` o `planned`. Los proyectos históricos y los creados por el análisis vigente tienen `planned` por defecto. `planning` queda reservado para integración futura. |
| `wizard_step` | 1–4, por defecto 1. Su significado operativo corresponde a los borradores. |
| `draft_request_id` | UUID opcional, único por propietario cuando existe, para futuras solicitudes idempotentes. |
| `updated_at` | Filas anteriores inicializadas con su `created_at`. Las nuevas filas reciben la fecha actual. |
| `revision` | Empieza en 1. El trigger incrementa la revisión en cada UPDATE del proyecto, independientemente del valor recibido. |

Un borrador puede existir sin diseños ni integrantes. Los estados no planificados exigen un título de 1–100 caracteres; se preservan títulos antiguos más largos. Un proyecto de ejemplo siempre es planificado.

La RPC de guardado comprueba la revisión esperada y actualiza la fila del proyecto una vez por guardado, dentro de la misma transacción que modifica sus relaciones. La eliminación histórica de un trabajador desvincula su perfil de proyecto; un trigger invocador incrementa la revisión del borrador afectado para evitar que un cliente sobrescriba esa modificación. Los detalles están definidos en [DRAFT_RPC.md](DRAFT_RPC.md).

## Relaciones

- Las tecnologías tienen nombre de 1–50 caracteres recortado y una restricción de unicidad insensible a mayúsculas por proyecto.
- Los diseños reservan posiciones 0–4. El índice único parcial de las posiciones se aplica a `pending`, `ready` y `deleting`, por lo que dos peticiones no pueden ocupar simultáneamente la misma posición y existen como máximo cinco reservas activas. Un registro `deleted` libera su posición y conserva la ruta y el identificador de solicitud para una futura reconciliación.
- El nombre del objeto se genera en PostgreSQL mediante propietario, proyecto, UUID del diseño y extensión derivada del MIME. Tamaño, MIME y estructura del digest SHA-256 están restringidos. Un digest almacenado es metadato; la futura Edge Function verificará los bytes reales.
- El identificador de solicitud de una imagen es único por proyecto. Los estados `ready` y `deleted` requieren sus marcas temporales de confirmación o eliminación, respectivamente. Estos estados representan el modelo relacional; las operaciones de Storage se integrarán posteriormente.
- La FK de los diseños restringe la eliminación del proyecto mientras exista una fila de diseño, para preservar las rutas necesarias durante la limpieza. El futuro proceso de eliminación deberá retirar los archivos mediante Storage API antes de purgar sus metadatos.
- Los integrantes tienen nombre de 1–100 caracteres, habilidades válidas del enum existente y disponibilidad entera de 0–168 horas semanales. El nombre y las habilidades son específicos del proyecto. Un trabajador existente se vincula con su UUID y puede participar una sola vez por proyecto. Un integrante nuevo permanece con `worker_id = null`; su conversión en trabajador global será una operación explícita. La eliminación de un trabajador desvincula su UUID y conserva el perfil del proyecto.

Las claves externas compuestas `(project_id, owner_id)` y `(worker_id, owner_id)` garantizan que todos los enlaces correspondan al mismo propietario, incluso bajo una futura operación privilegiada. Las restricciones e índices de `tasks`, `task_dependencies` y la asignación de trabajadores se preservan.

Consúltese [SECURITY.md](SECURITY.md) para los permisos y [ARCHITECTURE.md](ARCHITECTURE.md) para las fases de integración.
