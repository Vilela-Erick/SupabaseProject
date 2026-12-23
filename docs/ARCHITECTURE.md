# Arquitectura · InWU 2.0

## Bloque actual

El asistente de fase 3 queda registrado en `aad4168` y el esquema 4.1 en `f9c5e30`. La rama `feat/project-persistence` incorpora las operaciones de borradores de los bloques 4.2 y 4.3, registradas en el commit `7710434`. El bloque 4.4 incorpora Storage privado. El backend continúa en PostgreSQL, Supabase Auth y las Edge Functions existentes.

La tabla `projects` es la entidad canónica tanto para planes anteriores como para borradores. Las nuevas tablas `project_technologies`, `project_designs` y `project_members` describen sus relaciones. `workers`, `tasks`, `task_dependencies`, `public.skill` y `public.valid_skills` se reutilizan. El [diagrama y el diccionario](DATABASE.md) documentan el modelo resultante.

## Almacenamiento privado

El bucket `inwu-project-designs` vincula cada objeto a una fila de `project_designs`. La Edge Function `project-designs` verifica la sesión, valida los bytes y coordina Storage API con RPC restringidas. Las mutaciones usan leases y bloqueos del proyecto, y los cambios de estado aumentan su revisión. El propietario descarga únicamente los objetos confirmados mediante su sesión autenticada.

La recuperación de operaciones interrumpidas se apoya en los estados y tombstones persistentes. El descarte de un borrador se bloquea hasta verificar la eliminación de sus objetos. Véase [contrato, ciclo de vida y recuperación](DESIGN_STORAGE.md).

## Próximos bloques

1. Revisar los resultados del bloque 4.4.
2. Integración con el asistente para reabrir borradores, mostrar conflictos y distinguirlos de planes en la biblioteca.
3. Evaluar posteriormente la planificación sobre diseños confirmados.

El análisis rápido y la demo conservan el contrato existente. Las [RPC de borradores](DRAFT_RPC.md) proporcionan guardado transaccional, recuperación y eliminación condicionada. La ruta de reanudación y la planificación de borradores se implementarán en sus bloques correspondientes.

## Decisiones arquitectónicas

- [ADR 0001 · Identidad del proyecto y del equipo](adr/0001-project-draft-model.md)
- [ADR 0002 · Revisiones, reservas de diseños y permisos mínimos](adr/0002-draft-integrity-security.md)
- [ADR 0003 · Guardado transaccional e idempotencia](adr/0003-draft-rpc-transactions.md)
- [ADR 0004 · Coordinación de diseños privados](adr/0004-private-design-storage.md)
