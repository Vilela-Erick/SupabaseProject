# Contrato de integración de InWU

Este documento define la interfaz que implementarán ambos agentes. Las tablas se exponen en `public`. Los identificadores son UUID, las fechas de creación se devuelven en formato ISO 8601 y los nombres JSON usan `snake_case`.

## Datos y acceso

| Tabla | Campos |
| --- | --- |
| `workers` | `id`, `owner_id` (UUID de Auth), `name` (texto), `skills` (lista de `Skill`), `created_at` |
| `projects` | `id`, `owner_id`, `title` (texto), `created_at`, `is_example` (booleano). Cada análisis exitoso de Gemini crea un proyecto. |
| `tasks` | `id`, `project_id`, `title` (texto), `description` (texto), `required_skills` (lista de `Skill`), `status` (`TaskStatus`), `assignee_id` (UUID de `workers` o `null`), `position` (entero desde 0, único por proyecto), `created_at` |
| `task_dependencies` | `project_id`, `task_id`, `depends_on_task_id`. La clave es el par `(task_id, depends_on_task_id)`. Ambos extremos pertenecen al mismo proyecto. |

- `Skill` es uno de estos valores: `frontend`, `backend`, `ui_ux`, `database`, `qa`, `devops`. `skills` y `required_skills` contienen al menos un valor y omiten duplicados. La UI puede mostrar etiquetas en español y envía los valores de esta lista.
- `TaskStatus` es `todo`, `in_progress` o `done`. Todas las tareas se crean en `todo`.
- El frontend reutiliza la sesión de Supabase Auth y llama a `signInAnonymously()` si no tiene sesión. Las consultas y operaciones requieren el JWT de esa sesión. Para la demo, cada cuenta anónima ve sus propios trabajadores y proyectos.
- Supabase inicializa el equipo de ejemplo al crear una cuenta anónima. El equipo se puede editar o eliminar y la inicialización ocurre una sola vez, sin afectar cuentas anteriores.
- RLS limita la lectura y la gestión de trabajadores al propietario (`auth.uid()`). Las lecturas de tareas y dependencias siguen al propietario del proyecto. `assignee_id` solo admite trabajadores del propietario del proyecto y se pone en `null` al eliminar a un asignado. El cliente crea planes mediante la Edge Function o la RPC de ejemplo y cambia estados por RPC.

## Operaciones

| Operación | Entrada | Salida |
| --- | --- | --- |
| Leer `workers` | `SELECT` ordenado por `created_at`, luego `id` | Filas de trabajadores del usuario |
| Registrar trabajador en `workers` | `INSERT` de `{ name, skills }`. La base genera `id`, `owner_id` desde `auth.uid()` y `created_at`. El nombre se recorta y debe tener entre 1 y 100 caracteres. | Fila creada con `.select().single()` |
| Editar o quitar trabajador en `workers` | `UPDATE` de `{ name, skills }` o `DELETE`, filtrado por `id` | Fila actualizada o `id` eliminado |
| Leer `projects` | `SELECT` ordenado por `created_at` descendente, luego `id` ascendente | Proyectos del usuario, para recuperar el tablero tras recargar |
| Edge Function `analyze-interface` | `POST` con `Authorization: Bearer <access_token>` y cuerpo `multipart/form-data`. Campo `image` (PNG, JPEG o WebP, hasta 5 MiB). | HTTP 201 y un `Board` |
| RPC `create_example_project` | Sin argumentos | `Board` de ejemplo guardado. Reabrir conserva el avance del tablero. |
| RPC `get_project_board` | `{ p_project_id: UUID }` | `Board` |
| RPC `set_task_status` | `{ p_task_id: UUID, p_status: TaskStatus }` | `Board` actualizado del proyecto |

```ts
type Board = {
  project: Project;
  tasks: (Task & { dependency_ids: string[]; is_blocked: boolean })[];
};
```

`Project` y `Task` son las filas de `projects` y `tasks`. Las tareas y sus `dependency_ids` van ordenados por `position` de la tarea correspondiente. `dependency_ids` lista los prerrequisitos directos y vale `[]` cuando no hay ninguno. El nombre del asignado se resuelve a partir de `assignee_id` y la lista de trabajadores.

La Edge Function usa `{ "code": "...", "message": "..." }` para errores propios. Códigos: `invalid_image` (400), `unauthenticated` (401), `gemini_quota` (429), `analysis_failed` (502, incluye respuesta de Gemini inválida), `gemini_unavailable` (503 tras un reintento) e `internal_error` (500). El frontend también maneja errores HTTP de la plataforma usando el estado de la respuesta. Las RPC devuelven errores de Supabase con SQLSTATE `IW404` para recursos ausentes o ajenos, `IW409` para dependencias pendientes e `IW422` para estados o transiciones inválidos. La interfaz toma decisiones a partir del código.

## Análisis y dependencias

La Edge Function valida el JWT y la imagen, llama a Gemini con `GEMINI_API_KEY` y procesa este formato intermedio:

```ts
type Analysis = {
  title: string;
  tasks: {
    ref: string;
    title: string;
    description: string;
    required_skills: Skill[];
    depends_on: string[];
  }[];
};
```

El backend valida que los textos obligatorios y la lista de tareas tengan contenido, que las habilidades estén en el catálogo y que las referencias sean únicas y resuelvan dentro del mismo análisis. Rechaza dependencias duplicadas, autorreferencias y ciclos. Convierte `ref` en UUID y usa el orden de entrada para `position`. Persiste proyecto, tareas, asignaciones y dependencias en una sola transacción. La imagen se usa durante el análisis y el plan es el resultado persistido.

La demo instantánea utiliza un análisis preparado del dashboard y lo guarda mediante la misma función transaccional de planes. El tablero se identifica con `is_example` y conserva las mismas reglas de asignación y dependencias. La RPC no llama a Gemini.

## Asignación y Kanban

1. Procesar las tareas nuevas en orden de `position`. Un trabajador es elegible si tiene al menos una habilidad requerida.
2. Ordenar candidatos por cantidad de habilidades requeridas que posee (mayor primero), carga (menor primero) y UUID en orden ascendente como desempate final. Para cada tarea, el número de habilidades requeridas es fijo, así que contar coincidencias equivale a comparar porcentajes.
3. La carga inicial cuenta todas las tareas `todo` o `in_progress` asignadas en los proyectos del propietario, incluidas las bloqueadas. Cada nueva asignación suma uno a la carga de ese trabajador. Sin candidatos, guardar `assignee_id = null`. Serializar la lectura de carga y la escritura del plan con otros cambios de carga del mismo propietario.

El Kanban tiene columnas `todo`, `in_progress` y `done`. `is_blocked` se calcula en el backend a partir del estado de los prerrequisitos directos y es `true` si alguno está pendiente. El frontend muestra el bloqueo dentro de la columna de la tarea y deshabilita su movimiento.

La RPC acepta `todo → in_progress`, `in_progress → todo` e `in_progress → done`. Repetir el estado actual devuelve el tablero actual. `done` es terminal. La RPC comprueba propiedad, estado y dependencias en la transacción. Al completar una tarea, el tablero devuelto refleja los bloqueos recalculados de inmediato.
