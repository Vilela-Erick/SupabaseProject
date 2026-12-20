# Seguridad · Esquema de persistencia

## Modelo de autorización

La identidad continúa siendo el UUID de Supabase Auth. Las sesiones anónimas autenticadas utilizan el rol PostgreSQL `authenticated`. El propietario es `auth.uid()`; el rol `anon` corresponde a solicitudes sin una sesión de usuario.

| Entidad | Lectura de clientes | Mutación directa de clientes |
| --- | --- | --- |
| `projects` | Propio propietario, política anterior. | Denegada; las funciones de borrador, plan y demo realizan las operaciones autorizadas. |
| `project_technologies` | Propio propietario. | Denegada. |
| `project_designs` | Metadatos del propio propietario, incluyendo estados de recuperación. | Denegada. |
| `project_members` | Propio propietario. | Denegada. |

Cada tabla nueva habilita RLS, revoca privilegios heredados de `public`, `anon`, `authenticated` y `service_role` y concede exclusivamente `SELECT` a `authenticated`. Las políticas restringen las filas a `owner_id = (select auth.uid())`. Las claves externas compuestas limitan las relaciones a un solo propietario.

La revisión y las fechas se actualizan mediante triggers con `search_path` vacío, funciones de seguridad invocadora en `inwu_private` y permisos de ejecución directa revocados. El trigger privado de desvinculación usa `SECURITY DEFINER` exclusivamente para incrementar la revisión de un borrador propio cuando se borra el trabajador mediante el flujo de Equipo. Valida el actor cuando hay un JWT, la relación y la desaparición del trabajador. Los roles cliente carecen de permiso para ejecutarlo directamente.

## RPC de borradores

La lectura `get_project_draft` es invocadora y aplica las políticas vigentes. Las tres RPC de mutación usan `SECURITY DEFINER` para mantener las tablas cerradas a escrituras directas. Sus permisos se revocan de los roles generales y se conceden exclusivamente al rol autenticado.

Cada RPC obtiene la identidad de `auth.uid()` y las modificaciones bloquean la fila del borrador propio antes de comprobar la revisión. El guardado valida todos los datos de las listas, verifica expresamente la pertenencia de los trabajadores, y ejecuta las operaciones bajo el bloqueo de la fila padre. Los helpers privados conservan seguridad invocadora y permisos de ejecución directos revocados. Las funciones fijan `search_path = ''` y califican las tablas por esquema. No se exponen identificadores ni detalles de filas ajenas en los errores de integridad.

La eliminación queda bloqueada mientras exista cualquier metadato de diseño. Se conserva la relación restrictiva del esquema hasta que la futura operación coordine la limpieza mediante Storage API.

## Alcance del almacenamiento

La tabla `project_designs` guarda exclusivamente metadatos, digest, ruta generada y estado. Las restricciones de la tabla validan los límites del modelo relacional. Los bytes reales se verificarán en el entorno confiable de la futura Edge Function; los archivos pendientes quedarán excluidos de cualquier generación basada en diseños.

El bucket histórico `inwu-images` y sus políticas permanecen vigentes. Las políticas del bucket permanente, la autorización de descargas, la reconciliación y las operaciones de eliminación de archivos pertenecen al siguiente bloque. Ningún test de este bloque carga o elimina archivos reales de Storage.

Las futuras operaciones privilegiadas de Storage verificarán el propietario internamente y restringirán los permisos a las operaciones necesarias. Las credenciales privilegiadas se mantendrán en las Edge Functions y fuera de las variables públicas del frontend.

## Pruebas del esquema

`supabase/tests/project_persistence.sql` crea dos identidades anónimas, establece sus UUID bajo el rol autenticado y verifica que cada una vea exclusivamente sus filas. Comprueba privilegios de modificación y eliminación, acceso sin sesión, integridad de FK y privilegios de las funciones.

`supabase/tests/project_persistence_concurrency.sh` ejecuta sesiones PostgreSQL independientes contra el contenedor local para verificar el límite de reservas activas y la detección de una revisión obsoleta. Las pruebas de aislamiento de archivos mediante Storage se realizarán después de implementar sus operaciones.

`supabase/tests/project_draft_rpcs.sql` verifica transacciones, RLS, contratos, propietarios distintos, revisiones e idempotencia. `supabase/tests/project_draft_api.test.mjs` crea dos sesiones anónimas independientes mediante Supabase Auth local, realiza peticiones concurrentes por PostgREST y revierte o elimina sus fixtures locales. La clave privilegiada de prueba se usa únicamente para limpiar los usuarios de prueba y no se registra.
