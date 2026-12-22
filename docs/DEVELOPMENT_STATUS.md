# Estado de desarrollo de InWU 2.0

**Actualizado:** 21 de diciembre de 2026.

## Punto de partida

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

## Pendientes para el próximo bloque

1. Integrar la persistencia, gestión de revisiones, recuperación y previsualizaciones de imágenes privadas en el asistente y la biblioteca (4.5).
2. Evaluar un mecanismo administrativo de reconciliación de sesiones perdidas y objetos tardíos. Actualmente se reconcilia manualmente.
3. Preparar la transición de planificación en una fase posterior.

La entrega actual conserva el análisis rápido, la demo, el Kanban y las migraciones anteriores. El bloque 4.4 queda cerrado en el commit `fbf65b2`; la integración visual de la fase 4.5 continúa pendiente.

## Bloque 4.5.1 · Servicios TypeScript

Implementado en `feat/project-persistence` a partir del commit `fbf65b2`, aprobado y registrado en commit independiente, tras repetir las pruebas del frontend, análisis y compilación.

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