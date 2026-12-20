# Arquitectura · InWU 2.0

## Bloque actual

El asistente de fase 3 queda registrado en `aad4168`. La rama `feat/project-persistence` incorpora el primer bloque de persistencia: esquema relacional y seguridad de lectura. El backend continúa en PostgreSQL, Supabase Auth y las Edge Functions existentes.

La tabla `projects` es la entidad canónica tanto para planes anteriores como para borradores. Las nuevas tablas `project_technologies`, `project_designs` y `project_members` describen sus relaciones. `workers`, `tasks`, `task_dependencies`, `public.skill` y `public.valid_skills` se reutilizan. El [diagrama y el diccionario](DATABASE.md) documentan el modelo resultante.

## Próximos bloques

1. RPC transaccional de guardado y recuperación, validación de propietario y revisión esperada.
2. Edge Function de diseños para reservar y validar imágenes, confirmar cargas, compensar fallos y eliminar objetos privados. Las rutas canónicas, posiciones, estados y claves de solicitud definidas en PostgreSQL serán su base.
3. Integración con el asistente para reabrir borradores, mostrar conflictos y distinguirlos de planes en la biblioteca.
4. Pruebas integradas de Auth, Storage y persistencia mediante usuarios anónimos autenticados independientes.

El análisis rápido y la demo conservan el contrato existente. En el bloque actual los borradores son una capacidad del esquema con escrituras reservadas para la futura integración. La ruta de reanudación y la planificación de borradores se implementarán en sus bloques correspondientes.

## Decisiones arquitectónicas

- [ADR 0001 · Identidad del proyecto y del equipo](adr/0001-project-draft-model.md)
- [ADR 0002 · Revisiones, reservas de diseños y permisos mínimos](adr/0002-draft-integrity-security.md)
