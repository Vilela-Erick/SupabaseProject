# Estado de desarrollo de InWU 2.0

**Actualizado:** 20 de diciembre de 2026.

## Punto de partida

- Identidad visual y biblioteca: `f62adad`.
- Asistente de cuatro pasos (fase 3): `aad4168`.
- Esquema relacional y restricciones (fase 4.1): `f9c5e30`, commit independiente revisado.
- Rama de trabajo: `feat/project-persistence`.
- Entorno local: Ubuntu WSL 2, Docker Engine 29.9.3 y Supabase CLI estable 3.7.0, verificada por checksum. PostgreSQL, Auth, Storage, Realtime, Kong, PostgREST, Postgres Meta y Edge Runtime disponibles.
- El checkout compartido entre Windows y WSL tiene `core.autocrlf=true`.
- Inicio, detención, reinicio y pruebas: [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md).

## Fase 4 · Bloques 4.1, 4.2 y 4.3

Implementado y aplicado exclusivamente a la base local en `127.0.0.1:54322`:

| Migración | Estado |
| --- | --- |
| 20261210164247 | Registrada, histórica. |
| 20261210164347 | Registrada, histórica. |
| 20261210170956 | Registrada, histórica. |
| 20261220090000 | Aplicada localmente y validada. |
| 20261220093000 | RPC de borradores aplicada y validada localmente. |
| 20261220093100 | Revisión por desvinculación de un trabajador aplicada y validada localmente. |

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
- Se restringe la eliminación de cualquier borrador con metadatos de diseños, hasta coordinar Storage.

Contrato de parámetros, salidas y errores, y límites de idempotencia: [DRAFT_RPC.md](DRAFT_RPC.md).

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

Las pruebas SQL se ejecutaron dentro de `supabase_db_inwu`, la instancia Docker local. Las pruebas de concurrencia limpiaron sus fixtures y las demás usaron rollback. Las pruebas de API crearon y eliminaron cuentas temporales bajo el servidor local. El esquema de Storage del bloque futuro no se ha aplicado.

## Pendientes para el próximo bloque

1. Revisar y aprobar los bloques 4.2 y 4.3 antes de registrar su commit independiente.
2. Implementar las operaciones de reserva, subida, confirmación, recuperación y eliminación en Storage privado, incluyendo validación de bytes y reconciliación.
3. Integrar la recuperación del borrador y los conflictos de versión en el asistente y la biblioteca según el contrato acordado.
4. Añadir las pruebas de integración de Storage, incluyendo fallos parciales de subida y eliminación efectiva del archivo.
5. Preparar la transición de planificación en una fase posterior.

Gemini, las migraciones históricas, el frontend y el contrato de análisis conservan su implementación. Las modificaciones de los bloques 4.2 y 4.3 quedan pendientes de commit para revisión.
