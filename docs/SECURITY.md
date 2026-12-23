# Seguridad · Esquema de persistencia

## Modelo de autorización

La identidad es el UUID de Supabase Auth. El frontend admite registro e inicio de sesión con correo y contraseña, persistencia de sesión y acceso invitado explícito. Una cuenta invitada puede vincular un correo conservando su UUID y sus recursos. Las sesiones anónimas autenticadas utilizan el rol PostgreSQL `authenticated`. El propietario es `auth.uid()`; el rol `anon` corresponde a solicitudes sin una sesión de usuario.

| Entidad | Lectura de clientes | Mutación directa de clientes |
| --- | --- | --- |
| `projects` | Propio propietario, política anterior. | Denegada; las funciones de borrador, plan y demo realizan las operaciones autorizadas. |
| `project_technologies` | Propio propietario. | Denegada. |
| `project_designs` | Metadatos del propio propietario, incluyendo estados de recuperación. | Denegada. |
| `project_members` | Propio propietario. | Denegada. |

Cada tabla nueva habilita RLS, revoca privilegios heredados de `public`, `anon`, `authenticated` y `service_role` y concede exclusivamente `SELECT` a `authenticated`. Las políticas restringen las filas a `owner_id = (select auth.uid())`. Las claves externas compuestas limitan las relaciones a un solo propietario.

La revisión y las fechas se actualizan mediante triggers con `search_path` vacío, funciones privadas y permisos de ejecución directa revocados. El trigger privado de desvinculación usa `SECURITY DEFINER` para incrementar la revisión de un borrador propio cuando se borra el trabajador mediante el flujo de Equipo. Valida el actor cuando hay un JWT, la relación y la desaparición del trabajador. Durante la planificación rechaza la desvinculación para proteger la composición del equipo. Los roles cliente carecen de permiso para ejecutarlo directamente.

## RPC de borradores

La lectura `get_project_draft` es invocadora y aplica las políticas vigentes. Las tres RPC de mutación usan `SECURITY DEFINER` para mantener las tablas cerradas a escrituras directas. Sus permisos se revocan de los roles generales y se conceden exclusivamente al rol autenticado.

Cada RPC obtiene la identidad de `auth.uid()` y las modificaciones bloquean la fila del borrador propio antes de comprobar la revisión. El guardado valida todos los datos de las listas, verifica expresamente la pertenencia de los trabajadores, y ejecuta las operaciones bajo el bloqueo de la fila padre. Los helpers privados conservan seguridad invocadora y permisos de ejecución directos revocados. Las funciones fijan `search_path = ''` y califican las tablas por esquema. No se exponen identificadores ni detalles de filas ajenas en los errores de integridad.

La RPC de eliminación directa queda bloqueada mientras exista cualquier metadato de diseño. El descarte mediante la Edge Function coordina la limpieza física antes de purgar los registros.

## Almacenamiento privado

El bucket `inwu-project-designs` es privado, admite PNG, JPEG y WebP de hasta 5 MiB, y deniega escrituras directas al cliente. La política SELECT exige que la operación de Storage sea `storage.object.get_authenticated`, que los metadatos correspondan a `auth.uid()`, que la ruta sea exacta y que el diseño esté `ready`. Las operaciones de firma, listado, modificación y eliminación directa no reciben permiso. El bucket histórico `inwu-images` conserva sus políticas.

La Edge Function valida cada token mediante Supabase Auth y obtiene el UUID de la sesión. Las RPC de servidor con `SECURITY DEFINER` permiten las mutaciones controladas aun con las tablas protegidas, fijan `search_path = ''`, bloquean la fila del proyecto propio y requieren que el diseño pertenezca a ese proyecto y propietario. Solo `service_role` puede ejecutarlas. La clave de servicio permanece en las variables del entorno Edge; los clientes y las respuestas reciben exclusivamente datos autorizados.

El contenido se valida con SHA-256, longitud, extensión, firmas del contenedor y decodificación real en WASM con límites de recursos. El objeto se vuelve a leer antes de confirmarlo. Solamente la Edge Function puede solicitar confirmación, y PostgreSQL comprueba el lease y la existencia del objeto. Las reservas y los objetos en eliminación no se sirven por Storage. La recuperación y las cuarentenas se describen en [DESIGN_STORAGE.md](DESIGN_STORAGE.md).

## Planificación y proveedor de IA

`plan-project` valida el JWT con Supabase Auth. Deriva el propietario y solicita el snapshot autorizado mediante `begin_project_planning`. Comprueba la longitud y el SHA-256 de cada diseño listo antes de enviar los datos y el contexto a Gemini desde el servidor. Los diseños se procesan externamente por el proveedor; en solicitudes de mayor tamaño se utilizan archivos temporales de Gemini y se intenta eliminarlos al finalizar.

Las RPC `begin_project_planning`, `finish_project_planning` y `fail_project_planning` fijan `search_path = ''` y limitan la ejecución a `service_role`. Comprueban propietario, estado y revisión o token de lease según la operación. El parser rechaza respuestas con habilidades, referencias o dependencias inválidas, incluidos ciclos. La finalización atómica protege la identidad del proyecto y la integridad de tareas, integrantes y dependencias frente a fallos intermedios. Las pruebas automatizadas utilizan respuestas controladas del proveedor.

## Pruebas del esquema

`supabase/tests/project_persistence.sql` crea dos identidades anónimas, establece sus UUID bajo el rol autenticado y verifica que cada una vea exclusivamente sus filas. Comprueba privilegios de modificación y eliminación, acceso sin sesión, integridad de FK y privilegios de las funciones.

`supabase/tests/project_persistence_concurrency.sh` ejecuta sesiones PostgreSQL independientes contra el contenedor local para verificar el límite de reservas activas y la detección de una revisión obsoleta. Las pruebas de aislamiento de archivos se ejecutan mediante Auth, Edge Runtime y Storage locales.

`supabase/tests/project_draft_rpcs.sql` verifica transacciones, RLS, contratos, propietarios distintos, revisiones e idempotencia. `supabase/tests/project_draft_api.test.mjs` crea dos sesiones anónimas independientes mediante Supabase Auth local, realiza peticiones concurrentes por PostgREST y revierte o elimina sus fixtures locales. La clave privilegiada de prueba se usa únicamente para limpiar los usuarios de prueba y no se registra.

`supabase/tests/project_design_storage.sql` verifica permisos de las RPC, existencia física antes de confirmar, leases vencidos, cuarentena y descarte. `supabase/tests/project_design_api.test.mjs` verifica cargas, descargas, reintentos y operaciones interrumpidas con dos sesiones independientes y un bucket real.

`supabase/tests/project_planning.sql` y `supabase/tests/project_planning_api.test.mjs` comprueban permisos de planificación, aislamiento, leases, rollback, asignaciones y transiciones del Kanban. La segunda suite utiliza Auth, Storage y PostgreSQL locales e inyecta una respuesta de Gemini. Las instrucciones de ejecución están en [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md#validation).
