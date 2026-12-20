# Seguridad · Esquema de persistencia

## Modelo de autorización

La identidad continúa siendo el UUID de Supabase Auth. Las sesiones anónimas autenticadas utilizan el rol PostgreSQL `authenticated`. El propietario es `auth.uid()`; el rol `anon` corresponde a solicitudes sin una sesión de usuario.

| Entidad | Lectura de clientes | Mutación directa de clientes |
| --- | --- | --- |
| `projects` | Propio propietario, política anterior. | Denegada; se conserva el acceso existente mediante funciones de plan y demo. |
| `project_technologies` | Propio propietario. | Denegada. |
| `project_designs` | Metadatos del propio propietario, incluyendo estados de recuperación. | Denegada. |
| `project_members` | Propio propietario. | Denegada. |

Cada tabla nueva habilita RLS, revoca privilegios heredados de `public`, `anon`, `authenticated` y `service_role` y concede exclusivamente `SELECT` a `authenticated`. Las políticas restringen las filas a `owner_id = (select auth.uid())`. Las claves externas compuestas limitan las relaciones a un solo propietario.

La revisión y las fechas se actualizan mediante triggers con `search_path` vacío, funciones de seguridad invocadora en `inwu_private` y permisos de ejecución directa revocados. Este bloque carece de nuevas funciones `SECURITY DEFINER` y de RPC expuestas.

## Alcance del almacenamiento

La tabla `project_designs` guarda exclusivamente metadatos, digest, ruta generada y estado. Las restricciones de la tabla validan los límites del modelo relacional. Los bytes reales se verificarán en el entorno confiable de la futura Edge Function; los archivos pendientes quedarán excluidos de cualquier generación basada en diseños.

El bucket histórico `inwu-images` y sus políticas permanecen vigentes. Las políticas del bucket permanente, la autorización de descargas, la reconciliación y las operaciones de eliminación de archivos pertenecen al siguiente bloque. Ningún test de este bloque carga o elimina archivos reales de Storage.

Las futuras RPC privilegiadas verificarán el propietario internamente y restringirán los permisos a las operaciones necesarias. Las credenciales privilegiadas se mantendrán en las Edge Functions y nunca en las variables públicas del frontend.

## Pruebas del esquema

`supabase/tests/project_persistence.sql` crea dos identidades anónimas, establece sus UUID bajo el rol autenticado y verifica que cada una vea exclusivamente sus filas. Comprueba privilegios de modificación y eliminación, acceso sin sesión, integridad de FK y privilegios de las funciones.

`supabase/tests/project_persistence_concurrency.sh` ejecuta sesiones PostgreSQL independientes contra el contenedor local para verificar el límite de reservas activas y la detección de una revisión obsoleta. Las pruebas de aislamiento mediante peticiones reales a Auth y Storage se realizarán después de implementar sus operaciones.
