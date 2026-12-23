# RPC de borradores · InWU 2.0

Las migraciones `20261220093000_inwu_project_draft_rpcs.sql` y `20261220093100_inwu_draft_worker_unlink_revision.sql` introducen estas operaciones, ampliadas por las migraciones de Storage y planificación. El asistente consume las RPC mediante `src/services/draftService.ts` y el coordinador `src/projectDraftPersistence.ts`, con la sesión de Supabase Auth y el propietario autenticado.

## Operaciones

| Operación | Entrada | Salida |
| --- | --- | --- |
| `create_project_draft` | `p_request_id: uuid`, `p_title: text`, `p_description: text|null`, `p_objective: text|null`, `p_wizard_step: integer`, `p_technologies: text[]`, `p_members: jsonb` | Borrador completo. La primera creación devuelve revisión 1. Los campos posteriores al título tienen valores por defecto. |
| `get_project_draft` | `p_project_id: uuid` | Proyecto propio en estado `draft` o `planning`, con sus relaciones. |
| `update_project_draft` | `p_project_id: uuid`, `p_expected_revision: bigint`, `p_title: text`, `p_description: text|null`, `p_objective: text|null`, `p_wizard_step: integer`, `p_technologies: text[]`, `p_members: jsonb` | Borrador completo, con revisión incrementada exactamente en 1. Todos los parámetros son obligatorios; las listas representan el conjunto completo deseado. |
| `delete_project_draft` | `p_project_id: uuid`, `p_expected_revision: bigint` | `{ project_id, revision, deleted: true }`. La revisión es la última versión del registro eliminado. |

La biblioteca consulta los proyectos del propietario mediante RLS y distingue los estados `draft`, `planning` y `planned`. Para listar específicamente los borradores editables se puede usar:

```ts
supabase.from('projects')
  .select('*')
  .eq('planning_state', 'draft')
  .order('updated_at', { ascending: false })
```

### Estructura de lectura

```ts
type Draft = {
  project: ProjectRow
  technologies: string[]
  members: ProjectMemberRow[]
  designs: ProjectDesignRow[]
}

type DraftMemberInput = {
  id: string // UUID estable de la relación, generado al agregar al borrador
  worker_id?: string | null
  name: string
  skills: Skill[]
  availability_hours: number
}
```

`ProjectRow` incluye los campos existentes del proyecto y `description`, `objective`, `planning_state`, `wizard_step`, `draft_request_id`, `revision`, `discard_revision` y `updated_at`. La respuesta de PostgreSQL también contiene los campos del lease de planificación. Las filas de integrantes y diseños usan los nombres del [esquema relacional](DATABASE.md). Se obtiene un resultado consistente con las tecnologías ordenadas por nombre, los integrantes por fecha e identificador, y los diseños activos por posición. Los registros de diseños en estado `deleted` se conservan como metadatos de reconciliación y quedan fuera de la lectura del borrador.

### Validación y actualización

El servidor recorta y valida títulos, tecnologías y nombres de integrantes. Las listas de tecnologías carecen de duplicados insensibles a mayúsculas y pueden estar vacías. Los integrantes requieren UUID, nombre válido, habilidades del catálogo existente sin duplicados y disponibilidad entera de 0 a 168 horas. El campo `worker_id` puede omitirse o ser nulo para un perfil pendiente. Cuando existe, la RPC verifica que el trabajador pertenece al propietario. Un UUID de relación o de trabajador solo puede aparecer una vez en la lista. Las claves inesperadas del objeto de integrante se rechazan.

La RPC sincroniza las listas completas, conserva los identificadores y fechas de creación de los integrantes existentes, y elimina las relaciones omitidas. Cambiar el trabajador asociado y sus datos de proyecto es posible sin modificar el registro global de `workers`. Una selección de tecnologías o equipo vacía es válida. Los diseños no se escriben mediante estas RPC.

## Transacciones, revisiones y conflictos

Las operaciones de modificación adquieren un bloqueo de fila sobre el borrador, comprueban la revisión esperada, aplican las relaciones y actualizan el proyecto una vez. El trigger de `projects` incrementa la revisión y actualiza la fecha. Aunque el cliente envíe los mismos datos, un guardado aceptado incrementa la revisión una vez. Un fallo en cualquier sentencia revierte la operación completa, incluida la revisión.

El flujo de eliminación de trabajadores puede desvincular relaciones de integrantes por su clave foránea. Un trigger privado con `SECURITY DEFINER` detecta la eliminación real del trabajador e incrementa la revisión del borrador afectado. El privilegio permite que el borrado autorizado desde Equipo actualice la revisión sin conceder permisos directos de escritura sobre proyectos. El trigger comprueba la identidad del actor cuando existe, el propietario y la relación. Durante el estado `planning` rechaza la desvinculación del trabajador; la planificación debe resolverse antes de eliminarlo. El intercambio de integrantes que siguen registrados dentro de una RPC no activa ese incremento adicional.

| SQLSTATE | Significado |
| --- | --- |
| `IW401` | Falta una identidad autenticada. |
| `IW404` | Proyecto inexistente, perteneciente a otro propietario o fuera del estado permitido por la operación. |
| `IW422` | Datos inválidos o asociación no válida. |
| `IW409` | Conflicto de revisión o eliminación bloqueada. |

PostgREST devuelve el SQLSTATE en `error.code`, el mensaje en `error.message` y la información estructurada en `error.details` (texto JSON). El cliente debe interpretar el código de negocio. Ejemplo de conflicto:

```json
{
  "code": "IW409",
  "message": "El borrador ha cambiado desde la última lectura.",
  "details": "{\"reason\":\"revision_conflict\",\"current_revision\":2}"
}
```

Ante `revision_conflict`, el cliente conserva los cambios locales y permite elegir recuperar la versión guardada o conservar los campos editados con una revisión recuperada explícitamente. El siguiente guardado vuelve a comprobar la revisión. Una cancelación transaccional por deadlock o serialización (`40P01` o `40001`) requiere consultar la versión vigente antes de reintentar.

## Idempotencia

El cliente genera un UUID de solicitud una sola vez por creación. La restricción única parcial de `projects(owner_id, draft_request_id)` arbitra creaciones simultáneas mediante `INSERT ... ON CONFLICT DO NOTHING`. Una repetición devuelve la versión vigente mientras el proyecto esté en `draft` o `planning`; la carga repetida no se aplica. Si ya está planificado, se recupera por su identificador mediante el tablero. El mismo UUID pertenece a un espacio separado para cada propietario.

El identificador permanece asociado al proyecto mientras exista la fila. Si se elimina deliberadamente el borrador, la clave queda disponible; un cliente debe descartar la solicitud después de confirmar la eliminación. La actualización y la eliminación usan revisión esperada, con lo que una repetición después de una mutación exitosa recibe conflicto o borrador inexistente según corresponda.

## Eliminación y seguridad

`delete_project_draft` elimina únicamente un borrador propio, con la revisión vigente y sin filas de diseños. Las relaciones de integrantes y tecnologías se eliminan por cascada; los trabajadores registrados permanecen. Cualquier fila de `project_designs`, incluso un tombstone, bloquea la eliminación con `IW409` y `details.reason = "designs_associated"`, acompañado de la revisión actual. Para borradores con diseños, el bloque 4.4 ofrece el descarte coordinado mediante la Edge Function project-designs. Véase [DESIGN_STORAGE.md](DESIGN_STORAGE.md).

La lectura funciona bajo RLS con seguridad invocadora. Crear, actualizar y eliminar necesitan `SECURITY DEFINER` porque las tablas de escritura permanecen cerradas al cliente. Cada función verifica `auth.uid()`, fuerza `search_path = ''` y filtra por propietario. Los privilegios de ejecución quedan limitados a `authenticated`; los helpers son privados y carecen de permisos de ejecución para roles cliente. Las claves foráneas compuestas constituyen una restricción adicional en las asociaciones.

Las pruebas SQL y las pruebas reales de Auth y PostgREST se ejecutan exclusivamente sobre la instancia local. Véase [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md).
