# ADR 0003 · Guardado transaccional e idempotencia

**Estado:** aceptada e implementada.

## Problema

El asistente necesita crear, recuperar y guardar un borrador completo, con listas de tecnologías e integrantes. Una escritura parcial o una revisión obsoleta pueden producir una versión inconsistente. La creación debe tolerar reintentos concurrentes.

## Alternativas

- Escrituras directas a cada tabla desde el cliente.
- RPC transaccional con bloqueo del proyecto y comparación explícita de revisión.

## Decisión

Crear tres RPC de escritura con `SECURITY DEFINER` y autorización interna por `auth.uid()`, y una RPC de lectura invocadora. El listado usa las políticas RLS existentes. El guardado sincroniza las relaciones como conjuntos completos, preservando identificadores. La fila padre se actualiza una vez por guardado y activa el trigger de revisión.

La clave idempotente es el UUID por propietario de la solicitud de creación, protegido por un índice único parcial. Las repeticiones retornan la versión vigente del borrador. La eliminación de la fila permite reutilizar el UUID, por lo que el cliente lo descarta tras confirmar la eliminación.

El borrado de un trabajador global desvincula su relación y genera una nueva revisión en el borrador afectado. El trigger privado usa seguridad de definidor, dado que el rol autenticado puede eliminar trabajadores y carece de permisos directos de actualización de proyectos. Comprueba identidad y propiedad, carece de permisos de ejecución para clientes y fija un `search_path` vacío. Los cambios de asociaciones dentro del guardado, donde el trabajador anterior sigue existiendo, dejan el incremento a cargo de la fila padre. Los borradores con cualquier metadato de diseño permanecen bloqueados frente a la eliminación hasta coordinar Storage.

## Consecuencias

La escritura multitabla es atómica y dos guardados con la misma revisión compiten por el bloqueo de la fila. Los conflictos usan `IW409` con un detalle JSON. Los bloqueos concurrentes pueden provocar errores transitorios de PostgreSQL, que deben reintentarse después de recuperar la revisión. La lectura y la integridad del propietario se mantienen en PostgreSQL.
