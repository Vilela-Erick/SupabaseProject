# Contrato de Storage privado · Bloque 4.4

## Acceso y operaciones

Las sesiones autenticadas, incluso las anónimas de Supabase Auth, llaman a `POST /functions/v1/project-designs` con su token Bearer. Los identificadores son UUID. Excepto `upload`, todas las acciones usan JSON. El servidor deriva el propietario de Auth y la ruta de PostgreSQL. Las propiedades adicionales de una solicitud, como `owner_id` u `object_path`, no intervienen en la autorización ni en la ruta.

| Acción | Entradas además de `action` y `project_id` | Salida |
| --- | --- | --- |
| `reserve` | `request_id`, `original_name`, `content_type`, `byte_size`, `sha256` en hexadecimal minúsculo | Fila de `project_designs` con UUID, ruta asignada y estado. |
| `upload` | Formulario multipart con `design_id` e `image` (archivo) | Fila `ready` tras verificar los bytes almacenados. Un reintento con los mismos bytes retorna la fila existente. |
| `reconcile` | `design_id` | Fila recuperada, en estado `ready`, `pending` o `deleted`. |
| `delete` | `design_id` | Fila `deleted` tras comprobar la ausencia del objeto. |
| `delete_draft` | `expected_revision` | HTTP 200 con `project_id`, `deleted: true` y `revision`. HTTP 202 con `deleted: false, pending: true` si otro lote requiere recuperación. |

Consultar mediante `get_project_draft` o la lectura RLS de `project_designs`. La segunda incluye tombstones y permite recuperar una operación cuyo resultado se perdió. Para previsualizar o descargar, usar `supabase.storage.from('inwu-project-designs').download(object_path)` con la sesión del propietario. La política admite únicamente la operación de descarga autenticada de Storage y exige estado `ready`. El frontend futuro puede crear una URL Blob temporal y liberarla al desmontar.

Las reservas ocupan una posición 0–4 desde su creación. Repetir el UUID de solicitud con los mismos datos devuelve el registro existente. Cambiar sus metadatos devuelve conflicto. Una reserva eliminada conserva su UUID y no se reactiva. Para otra imagen se requiere una nueva clave.

Las operaciones incrementan la revisión del proyecto cuando reservan una posición o cambian el estado observable del diseño. Un lease operativo no incrementa la revisión. Recuperar el borrador completo después de cada mutación permite conocer la revisión vigente para el siguiente guardado. Durante el descarte, el guardado y las reservas quedan bloqueados.

## Ciclo de vida

| Estado | Significado |
| --- | --- |
| `pending` | Reserva de capacidad, con o sin bytes físicos. El propietario puede consultar metadatos. La descarga está cerrada. |
| `ready` | Bytes almacenados, descargados de nuevo, validados y confirmados con lease vigente. |
| `deleting` | Se ha solicitado eliminar la imagen. El acceso de lectura queda cerrado y sigue ocupando posición. |
| `deleted` | Ausencia física comprobada. La posición se libera y se conserva un tombstone con la ruta y la clave de solicitud. |

El límite de 5 MiB se aplica al bucket, a los metadatos SQL, al archivo multipart y a los bytes reales. La Edge Function verifica longitud, SHA-256, MIME esperado, extensión del nombre, firma y final del contenedor, y realiza una decodificación ImageMagick WASM con un paquete fijado a 0.0.47. Se rechazan advertencias del decodificador y errores de lectura. Los límites de recursos (8.192 píxeles por lado, 16.777.216 píxeles en total y memoria de decodificación limitada) reducen el riesgo de imágenes descomprimidas excesivas. El flujo está orientado a capturas estáticas. La verificación se realiza otra vez sobre los bytes leídos de Storage antes de confirmar.

## Coordinación y recuperación

- PostgreSQL bloquea primero el proyecto y luego cada diseño. `reserve_project_design`, `claim_project_design`, `finish_project_design`, `begin_project_discard` y `finish_project_discard` son RPC privadas de servidor con permiso de ejecución exclusivo de `service_role`. El UUID de lease es una comprobación adicional para terminar una operación; caduca a los cinco minutos.
- La reserva vence a los treinta minutos. Si no tiene objeto y aún no vence, reconciliar mantiene `pending`. Si vence sin objeto, se libera mediante eliminación confirmada. Si existe un objeto con bytes válidos, reconciliar confirma la reserva incluso si su plazo terminó. Si existe un archivo corrupto o incompatible, reconciliar lo elimina y conserva el tombstone.
- Si la escritura física pudo completarse y la respuesta se perdió, se conserva el lease. Al vencer puede adquirirse otro lease. Una escritura ambigua activa una cuarentena adicional de cinco minutos antes de permitir la liberación definitiva de la posición o la purga de metadatos. Los intentos de comunicación con Storage tienen un plazo de 20 segundos. Volver a reconciliar después de la cuarentena comprueba de nuevo la ausencia real.
- Se verifica el borrado con Storage API y con la ausencia de la fila en `storage.objects`. La función SQL nunca elimina las filas de Storage directamente. La confirmación requiere el objeto existente y un lease de subida o reconciliación.
- `delete_draft` marca primero el proyecto mediante `discard_revision` y excluye nuevas escrituras. Permite reintentar con la revisión original del descarte o la vigente. Procesa hasta cinco diseños pendientes por lote y omite tombstones ya comprobados sin lease ni objeto. La última transacción elimina metadatos y proyecto solo cuando todas las comprobaciones se cumplen. Si la respuesta final se pierde, recuperar el borrador devuelve IW404, lo que permite detectar que ya no está disponible.

HTTP 400 indica entradas inválidas. HTTP 401 exige sesión. HTTP 404 corresponde a un borrador o diseño no disponible para el usuario. HTTP 409 indica conflicto, capacidad completa, lease activo, cuarentena o descarte en curso. Los conflictos de revisión devuelven `IW409` con `details` que incluye `reason: revision_conflict` y `current_revision`. HTTP 413 indica exceso de tamaño. HTTP 502 indica fallo de coordinación o de un servicio dependiente.

La reconciliación es manual por diseño o por descarte de borrador. Se deben conservar las sesiones, los identificadores y los metadatos necesarios para reintentar. Una cuarentena temporal limita la carrera con solicitudes de Storage interrumpidas, pero PostgreSQL no puede cancelar una escritura física externa que supere el plazo. Los tombstones conservan las rutas mientras exista el proyecto y se pueden verificar otra vez. La comprobación periódica de objetos tardíos o reservas de sesiones perdidas requiere una operación administrativa futura. No existe tarea programada. La integración con el asistente corresponde al bloque 4.5.

Referencias de implementación: [descarga autenticada y permisos de Storage](https://supabase.com/docs/guides/storage/security/permissions) y [decodificación de imágenes en Edge Functions](https://supabase.com/docs/guides/functions/examples/image-manipulation).
