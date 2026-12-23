# ADR 0001 · Identidad del proyecto y del equipo

**Estado:** aceptada e implementada en el esquema.

## Problema

Los proyectos surgen del análisis de una captura y el equipo pertenece al espacio del propietario. Los borradores requieren identidad propia antes de generar tareas y una selección de trabajadores específica de cada proyecto.

## Alternativas

- Tablas separadas de borradores y promoción posterior a proyectos.
- Reutilizar `projects` con estados y relaciones normalizadas.

## Decisión

Ampliar `projects` con información, estado, paso y fechas. Los planes históricos reciben `planned`. Agregar tecnologías, diseños e integrantes como relaciones propias ligadas a propietario y proyecto mediante claves externas compuestas.

La identidad persistente del trabajador permanece en `workers`. La relación `project_members` guarda el nombre, las habilidades y disponibilidad específicas del proyecto. Los integrantes nuevos usan un vínculo de trabajador nulo hasta su conversión explícita.

## Consecuencias

Se conserva un único identificador de proyecto y cada trabajador puede reutilizarse en varios proyectos. Borrar un trabajador conserva sus perfiles de proyecto y elimina el vínculo, salvo durante una planificación en curso. Las rutas del frontend y las operaciones de persistencia distinguen proyectos planificados de borradores.
