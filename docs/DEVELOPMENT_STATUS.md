# Estado de desarrollo de InWU 2.0

**Actualizado:** 23 de diciembre de 2026.

## MVP integrado · release 2.0

El MVP fue desplegado en [inwu.vercel.app](https://inwu.vercel.app), con frontend en Vercel y backend en Supabase Cloud. El estado comunicado para la release confirma las once migraciones aplicadas y las tres Edge Functions activas. El 23 de diciembre se comprobó la disponibilidad pública del frontend mediante HTTP 200. La validación funcional registrada en este documento corresponde a la instancia local.

Rama de implementación `feat/project-persistence`. Storage del asistente registrado en `ebad658`, transición de planificación en `fb2189c` e integración frontend en `0e2397d`.

- Auth con correo y contraseña, sesión persistente, acceso invitado explícito y vinculación de correo conservando el UUID del propietario. Las rutas privadas requieren sesión.
- Asistente con borradores, diseños privados, revisiones, reconciliación, guardado explícito y resolución del conflicto mediante elección de versión. La biblioteca permite reabrir y descartar borradores, consultar el progreso real de proyectos y recuperar sus imágenes autorizadas.
- `plan-project` obtiene un snapshot autorizado del borrador, verifica los bytes de los diseños confirmados y entrega su contexto a Gemini. Utiliza el parser existente y la API Files del proveedor cuando el agregado supera 12 MiB; intenta eliminar los archivos temporales al terminar.
- `begin_project_planning`, `finish_project_planning` y `fail_project_planning` son RPC restringidas a service_role. Un lease de cinco minutos impide operaciones simultáneas y permite recuperar interrupciones. El commit transaccional crea los workers nuevos, tareas y dependencias y conserva el identificador del proyecto. Los reintentos de un plan ya confirmado devuelven su tablero.
- La asignación prioriza coincidencia de habilidades, luego carga activa relativa a las horas disponibles y finalmente UUID. Solo miembros disponibles del proyecto son elegibles. El Kanban conserva las reglas existentes y muestra también el equipo del proyecto.
- Las migraciones nuevas `20261222190000_inwu_draft_planning.sql` y `20261222190100_inwu_planning_worker_guard.sql` introducen el lease y protegen la pertenencia al equipo durante la generación. Las nueve migraciones anteriores permanecen intactas.

| Validación local | Resultado |
| --- | --- |
| Frontend | 63/63, repetida el 23 de diciembre. |
| Regresión de análisis y contratos de planificación | 21/21 (19 anteriores y 2 nuevas), repetida el 23 de diciembre. |
| SQL | 5/5 suites, incluyendo rollback, lease obsoleto, recuperación y asignación. |
| Concurrencia | 2/2 escenarios PostgreSQL; la integración HTTP también verifica generación simultánea. |
| Integración HTTP | 3/3: borradores, Storage y planificación; Auth, PostgreSQL y Storage reales, respuesta de Gemini controlada. |
| Chrome integral | Aprobado: registro, dos diseños, recarga, error real por falta de configuración de Gemini, generación con respuesta controlada, Kanban, progreso, cierre e inicio de sesión, reapertura y descarte de un segundo borrador. |
| TypeScript y build | Aprobados, repetidos el 23 de diciembre; Vite avisa de un chunk mayor de 500 kB. |

**Alcance de la evidencia:** la regresión local utilizó respuestas controladas de Gemini y comprobó el error real de configuración cuando faltaba la clave local. La generación mediante el proveedor real, la ruta de archivos grandes y la confirmación de correo mediante SMTP de producción requieren evidencia de pruebas externas independiente. Los datos privados y las transacciones se verificaron de forma real en local. Los archivos temporales de Gemini tienen el ciclo de vida del proveedor si falla su eliminación; la reconciliación de Storage de InWU sigue siendo explícita.

### Ejecutar y verificar

1. Iniciar el stack local según [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md), aplicar `supabase migration up --local` y servir las tres Edge Functions con `supabase functions serve --no-verify-jwt`. Para probar Gemini, añadir su clave a un archivo privado fuera del repositorio y servir con `--env-file /ruta/privada/gemini.env`.
2. En PowerShell, con las variables públicas locales de `.env.local`, ejecutar `npm.cmd run dev -- --host 127.0.0.1 --port 5173`.
3. Abrir `http://127.0.0.1:5173`, registrar una cuenta, crear un proyecto, subir diseños, configurar el equipo y generar la planificación. Reabrir desde Proyectos y mover una tarea para comprobar dependencias y progreso. El acceso invitado permite la demo y puede vincularse desde Cuenta.
4. Regresión reproducible: `npm.cmd run test:frontend`, `npm.cmd run build`, `node --experimental-transform-types --test supabase/tests/analysis.test.ts supabase/tests/planning_handler.test.ts`, los scripts HTTP existentes y `& .\supabase\tests\run_project_draft_api.ps1 -TestFile project_planning_api.test.mjs`. Con Vite y Edge Runtime activos, ejecutar también `& .\supabase\tests\run_project_draft_api.ps1 -TestFile mvp_browser.test.mjs`. Este último usa Chrome y un proveedor controlado dentro del navegador de prueba.

Las instrucciones de desarrollo y futuras publicaciones se mantienen en [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md). La auditoría previa al despliegue verificó en modo lectura la compatibilidad de las migraciones con PostgreSQL 17.12 y los registros existentes. El procedimiento de release incluye respaldo de base y objetos, configuración de Auth, variables públicas del frontend, secretos del proveedor y verificaciones funcionales en producción.

## Punto de partida histórico

- Identidad visual y biblioteca: `f62adad`.
- Asistente de cuatro pasos (fase 3): `aad4168`.
- Esquema relacional y restricciones (fase 4.1): `f9c5e30`, commit independiente revisado.
- RPC y borradores (bloques 4.2 y 4.3): `7710434`, commit independiente aprobado.
- Rama de trabajo: `feat/project-persistence`.
- Entorno local: Ubuntu WSL 2, Docker Engine 29.9.3 y Supabase CLI estable 3.7.0, verificada por checksum. PostgreSQL, Auth, Storage, Realtime, Kong, PostgREST, Postgres Meta y Edge Runtime disponibles.
- El checkout compartido entre Windows y WSL tiene `core.autocrlf=true`.
- Inicio, detención, reinicio y pruebas: [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md).

## Fase 4 · Bloques 4.1 a 4.4

Implementado y aplicado exclusivamente a la base local en `127.0.0.1:54322`:

| Migración | Estado |
| --- | --- |
| 20261210164247 | Registrada, histórica. |
| 20261210164347 | Registrada, histórica. |
| 20261210170956 | Registrada, histórica. |
| 20261220090000 | Aplicada localmente y validada. |
| 20261220093000 | RPC de borradores aplicada y validada localmente. |
| 20261220093100 | Revisión por desvinculación de un trabajador aplicada y validada localmente. |
| 20261220094000 | Bucket, RPC de Storage, leases y descarte aplicados localmente. |
| 20261220094100 | Política de descarga autenticada aplicada localmente. |
| 20261220094200 | Descarte por lotes aplicado localmente. |

- Extensión de proyectos con metadatos, estado, paso, fechas, clave idempotente y revisión incremental.
- Relaciones de tecnologías, diseños e integrantes con claves compuestas de propietario.
- Límites de archivos, rutas generadas y posiciones únicas para un máximo de cinco diseños activos.
- RLS con permisos de lectura para los propietarios autenticados.
- Triggers invocadores de revisión y actualización de fechas.
- Compatibilidad con los proyectos, trabajadores y Kanban anteriores.

Modelo y decisiones: [DATABASE.md](DATABASE.md), [ARCHITECTURE.md](ARCHITECTURE.md), [SECURITY.md](SECURITY.md) y [ADR](adr/).

### RPC y persistencia

- Crear y recuperar borradores, guardar información, tecnologías e integrantes y eliminar borradores sin diseños.
- Consultar borradores mediante la política existente de lectura de proyectos.
- El guardado transaccional adquiere el bloqueo del proyecto, comprueba la revisión, valida las relaciones y actualiza el padre exactamente una vez. Los errores revierten la modificación completa.
- La clave de solicitud de creación es única por propietario; los reintentos retornan el borrador vigente. La eliminación bloqueada y la revisión obsoleta devuelven errores estructurados.
- La eliminación de trabajadores durante el flujo histórico de Equipo conserva el perfil asociado y aumenta la revisión del borrador afectado. El trigger privado necesita permisos de definidor para tocar el proyecto protegido, con validación de actor y propietario.
- Se restringe la eliminación directa de cualquier borrador con metadatos de diseños. El bloque 4.4 implementa el descarte coordinado.

Contrato de parámetros, salidas y errores, y límites de idempotencia: [DRAFT_RPC.md](DRAFT_RPC.md).

### Bloque 4.4 · Storage

- Bucket privado, rutas asignadas por PostgreSQL y descargas de diseños confirmados bajo RLS.
- Reserva, carga, confirmación, eliminación y reconciliación mediante Edge Function y RPC de servidor.
- Decodificación real de PNG, JPEG y WebP, verificación de longitud y SHA-256, límites de recursos.
- Leases persistentes, expiración, cuarentena y descarte recuperable.
- Documentación de ciclo de vida, contratos y recuperación en [DESIGN_STORAGE.md](DESIGN_STORAGE.md).

## Validaciones

| Validación | Resultado |
| --- | --- |
| Línea base y repetición de pruebas del asistente | 9/9 aprobadas |
| Línea base y repetición de pruebas de análisis | 19/19 aprobadas |
| Prueba SQL histórica de Kanban | Aprobada antes y después de la migración |
| Prueba SQL del nuevo esquema | Aprobada, integridad, aislamiento de identidades, permisos y compatibilidad |
| Concurrencia de reserva del quinto diseño | Aprobada, una reserva aceptada y una rechazada |
| Concurrencia de dos actualizaciones con revisión 1 | Aprobada, una escritura aceptada y una rechazada |
| Pruebas SQL de RPC | Aprobadas: creación, lectura, guardado, rollback, revisión, idempotencia, propietarios, validaciones y eliminación restringida |
| Integración Auth y PostgREST local | Aprobada, dos sesiones anónimas independientes con solicitudes concurrentes, borradores aislados y limpieza de fixtures |
| Compilación del frontend existente | Aprobada; se repitió fuera del sandbox tras un error de acceso de Vite |

Las pruebas SQL se ejecutaron dentro de `supabase_db_inwu`, la instancia Docker local. Las pruebas de concurrencia limpiaron sus fixtures y las demás usaron rollback. Las pruebas de API crearon y eliminaron cuentas temporales bajo el servidor local. Las tres migraciones de Storage están aplicadas exclusivamente al entorno local.

## Validación de Storage

| Validación | Resultado |
| --- | --- |
| SQL de leases, confirmación, expiración, cuarentena y descarte | Aprobada con rollback. |
| HTTP real contra Auth, Edge Runtime, PostgreSQL y Storage | Aprobada: archivos privados, validación de bytes, tres formatos, concurrencia, reintentos, aislamiento y reconciliación. |
| Regresión de SQL histórico, integridad, RPC, concurrencia y API de borradores | Aprobada. |
| Pruebas de frontend y análisis | 9/9 y 19/19 aprobadas. |
| Compilación | Aprobada. |

Ejecutar la suite de Storage con `& .\supabase\tests\run_project_design_api.ps1` desde Windows. Si el Edge Runtime local se inició antes de añadir la función, servirla desde WSL mediante `~/.local/bin/supabase functions serve project-designs --no-verify-jwt`. La función verifica el token en su handler. Las pruebas de API guardan claves locales únicamente en variables del proceso.

## Cierre del bloque 4.4

Revalidación del 21 de diciembre de 2026 en la rama `feat/project-persistence`. Las nueve migraciones versionadas coinciden con el historial de PostgreSQL local. Se conservaron los datos y los contenedores existentes. Edge Runtime se inició nuevamente porque la API devolvía HTTP 503 al acceder a la función mientras ese servicio estaba detenido.

| Comprobación | Resultado real |
| --- | --- |
| Historial de migraciones | 9/9 aplicadas, sin pendientes. |
| SQL de Kanban, persistencia, RPC y Storage | 4/4 suites aprobadas con rollback. |
| Concurrencia PostgreSQL | 2/2 escenarios aprobados. |
| Integración HTTP de borradores | 1/1 aprobada. |
| Integración HTTP de diseños privados | 1/1 aprobada. |
| Validaciones del asistente | 9/9 aprobadas. |
| Regresión del análisis | 19/19 aprobadas. |
| Compilación TypeScript y Vite | Aprobada. |

La validación permitió registrar el bloque 4.4 en un commit independiente. Los tres documentos de estudio técnico se conservan como archivos locales fuera de ese commit. La integración con Gemini se verificó mediante pruebas de contrato con respuestas simuladas.

## Pendientes históricos al cierre de 4.4

1. Integrar la persistencia, gestión de revisiones, recuperación y previsualizaciones de imágenes privadas en el asistente y la biblioteca (4.5).
2. Evaluar un mecanismo administrativo de reconciliación de sesiones perdidas y objetos tardíos. Actualmente se reconcilia manualmente.
3. Preparar la transición de planificación en una fase posterior.

La entrega actual conserva el análisis rápido, la demo, el Kanban y las migraciones anteriores. El bloque 4.4 queda cerrado en el commit `fbf65b2`; la integración visual de la fase 4.5 continúa pendiente.

## Bloque 4.5.1 · Servicios TypeScript

Implementado en `feat/project-persistence` a partir del commit `fbf65b2`, aprobado y registrado en el commit `6739600`, tras repetir las pruebas del frontend, análisis y compilación.

- Cliente Supabase compartido con la API anterior. Servicios reutilizables de RPC de borradores y de Storage privado mediante Edge Functions, con sesión existente.
- Contratos tipados, revisión segura, identificadores del consumidor, SHA-256 mediante Web Crypto, errores normalizados y respuesta discriminada de descarte pendiente (HTTP 202).
- La interfaz y el asistente conservan su flujo actual. El autosave y los hooks de persistencia corresponden a bloques posteriores.

| Comprobación | Resultado |
| --- | --- |
| Pruebas automatizadas nuevas de servicios | 15/15 aprobadas |
| Pruebas anteriores del asistente y análisis | 9/9 y 19/19 aprobadas |
| Migraciones locales | 9/9 aplicadas |
| SQL y concurrencia | 4/4 suites y 2/2 escenarios aprobados |
| Integración HTTP anterior | 2/2 suites aprobadas |
| Prueba puntual real con los servicios nuevos | Aprobada, con creación, recuperación, actualización, almacenamiento y descarte |
| TypeScript y compilación Vite | Aprobados |

Código completo, operaciones, decisiones y limitaciones en [PROJECT_PERSISTENCE_SERVICES_REVIEW.md](PROJECT_PERSISTENCE_SERVICES_REVIEW.md). La integración visual del asistente y la gestión de conflictos, revisiones y recuperación por el consumidor corresponden a los siguientes bloques.

## Bloque 4.5.2 · Persistencia del asistente

Implementado sobre `6739600`, aprobado y registrado en `7e91749` después de comprobar el asistente manualmente con Supabase local.

- `projectDraftPersistence.ts` controla la sesión del borrador, los pasos 0–3/1–4, las revisiones, los estados y el bloqueo de escrituras simultáneas. `useProjectDraft.ts` lo integra con React.
- El avance y Guardar borrador validan y guardan la información, tecnologías, integrantes y paso. El retroceso conserva el formulario y guarda el paso si es válido; los datos incompletos o un error conservan la posición local como cambio sin guardar.
- Antes de crear se conserva el UUID en `#/analizar/solicitud/<uuid>`. La creación confirmada sustituye esa ruta por `#/analizar/borrador/<id>`. Una solicitud con respuesta perdida puede recuperarse mediante lectura RLS; los reintentos reutilizan la misma clave.
- Una recarga recupera el borrador completo y la revisión vigente. Un conflicto conserva los cambios locales y bloquea guardados hasta que el usuario decida cargar la versión guardada. Los diseños seleccionados son archivos locales y se pierden al recargar.
- La biblioteca y el sidebar siguen mostrando solo planes existentes; la entrada de borradores corresponde al bloque 4.5.5. El análisis rápido sigue disponible en `#/analizar/imagen`. La planificación desde el borrador y Storage visual quedan pendientes.

| Comprobación | Resultado |
| --- | --- |
| Pruebas frontend | 41/41 aprobadas (17 nuevas de este bloque). |
| Regresión del análisis | 19/19 aprobadas. |
| SQL y concurrencia de persistencia | 4/4 suites y 2/2 escenarios aprobados. |
| Integración HTTP de borradores y Storage | 2/2 suites aprobadas. |
| TypeScript de aplicación y suites | Aprobado. |
| Build de producción | Aprobado. |
| Prueba real del asistente en Chrome con Supabase local | Aprobada: doble clic, creación única, guardados hasta rev. 6, recarga real en Equipo, recuperación por UUID de solicitud, datos y paso restaurados, archivos locales sin persistir y limpieza de los fixtures. |

### Verificación manual

Con Supabase local y las variables públicas configuradas según [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md), ejecuta `npm.cmd run dev`. Abre `#/analizar`, introduce un nombre y tecnologías, pulsa Continuar, selecciona una imagen local, completa Equipo y guarda. Recarga el navegador en la ruta de borrador y comprueba el paso, la revisión y los datos recuperados. Guarda la URL para reabrirlo desde la misma sesión. Los archivos locales requieren seleccionarse de nuevo. El bloque 4.5.3 integrará Storage con las vistas.

## Bloque 4.5.3 · Storage privado en el asistente

Implementado sobre `7e91749`, registrado en `ebad658`.

- `projectDesigns.ts` gestiona reservas, SHA-256 para detectar duplicados, cargas secuenciales, eliminación física, reconciliación y reintentos explícitos. `useProjectDesigns.ts` conecta el estado con React. Las intenciones de reserva conservan únicamente su UUID en sessionStorage, asociado al proyecto y digest, para reintentar una respuesta perdida en la misma pestaña.
- `projectDraftPersistence.ts` comparte un bloqueo entre guardado y operaciones de archivos. Consulta el borrador antes y después de cada lote; adopta la nueva revisión solamente si la información persistida coincide con la última versión conocida. Los conflictos y fallos de sincronización bloquean escrituras, conservando las modificaciones locales.
- `ProjectDesignsStep.tsx` presenta estados individuales, selección y arrastre, eliminación y recuperación. Las tarjetas de Diseños y Revisión usan las filas de PostgreSQL; `designPreview.ts` descarga con la sesión existente y revoca Object URLs, incluso cuando una descarga termina después de desmontar.
- Para avanzar desde Diseños se requiere al menos una imagen confirmada y que todas las operaciones estén resueltas. Los archivos pendientes tras recarga se pueden reconciliar o volver a seleccionar con los metadatos originales. El modo demo conserva su selección local.

| Comprobación | Resultado |
| --- | --- |
| Pruebas frontend | 60/60 aprobadas (19 nuevas en este bloque). |
| Regresión del análisis | 19/19 aprobadas. |
| Migraciones | 9/9 aplicadas. |
| SQL y concurrencia | 4/4 suites y 2/2 escenarios aprobados. |
| Integración HTTP de borradores y Storage | 2/2 aprobadas. |
| TypeScript de aplicación y suites | Aprobado. |
| Build de producción local | Aprobado, con advertencia de Vite por chunk superior a 500 kB. |
| Prueba real en Chrome con Supabase local | Aprobada: dos PNG por selector/arrastre, duplicado rechazado, revisión y recarga con previsualizaciones autenticadas, eliminación de una imagen, descarga posterior denegada y revisión 12. Diseño y usuario temporales eliminados. |

### Verificación manual

Con Supabase local, Edge Runtime y las variables públicas configuradas, ejecuta `npm.cmd run dev`. Abre `#/analizar`, continúa con un nombre de proyecto, selecciona dos imágenes y espera el estado Guardado. Avanza a Revisión, recarga la ruta del borrador y verifica las previsualizaciones. Regresa a Diseños, elimina una imagen y verifica el recuento y la revisión actualizados.

Las reservas interrumpidas conservan la protección temporal del backend; los reintentos pueden requerir esperar el vencimiento del lease y la cuarentena. La detección de duplicados cubre el formulario, las filas recuperadas y los reintentos de una pestaña. Dos sesiones independientes que reservan simultáneamente el mismo contenido todavía pueden crear dos registros distintos, ya que el backend aplica unicidad por solicitud y posición. La resolución avanzada de conflictos, la biblioteca de borradores y la planificación con IA corresponden a los bloques posteriores.
