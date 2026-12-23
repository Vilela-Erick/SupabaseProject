# ADR 0002 · Revisiones, reservas de diseños y permisos mínimos

**Estado:** aceptada e implementada para el esquema.

## Problema

La escritura concurrente puede sobrescribir un borrador o reservar más imágenes de las permitidas. Los fallos de Storage pueden dejar objetos sin los metadatos necesarios para limpiarlos. Las nuevas tablas requieren aislamiento por propietario.

## Alternativas

- Validar cantidades y versiones únicamente en React.
- Aplicar restricciones y revisiones en PostgreSQL y exponer operaciones de escritura controladas.

## Decisión

El proyecto tiene una revisión incremental gestionada por un trigger. La futura RPC comprobará la revisión esperada y actualizará el padre una vez junto a sus relaciones, dentro de una transacción.

Las posiciones de los diseños se restringen a 0–4 con un índice único parcial para reservas activas. La ruta del objeto se genera en PostgreSQL y la solicitud es única por proyecto. Los registros eliminados conservan la ruta como tombstone, liberan su posición y permiten futuras reconciliaciones. Se restringe la eliminación física de proyectos con metadatos de diseños hasta que la operación de limpieza confirme su eliminación.

Las tablas nuevas aplican RLS y conceden exclusivamente lectura al rol autenticado. El propietario se deriva de la sesión. Las funciones de trigger usan seguridad invocadora y `search_path` vacío.

## Consecuencias

Los límites y la propiedad son independientes de React. La prueba de sesiones concurrentes comprueba las restricciones de PostgreSQL. Los cambios de las relaciones se coordinarán mediante la futura RPC y la subida, confirmación y eliminación física de imágenes se realizarán mediante Storage API en el bloque correspondiente.
