# InWU

InWU convierte una imagen de una interfaz en un plan de trabajo para un equipo de desarrollo. La demo de Supabase Builder Day sigue este recorrido: registrar trabajadores y habilidades, cargar una imagen, generar tareas y dependencias, asignar trabajadores y mover tareas en un Kanban que respeta las dependencias. El tiempo inicial es de 90 minutos.

## Estructura y responsables

| Responsable | Rutas | Entrega |
| --- | --- | --- |
| Frontend | `src/` y archivos de React, Vite, TypeScript y npm en la raíz | Registro de trabajadores, carga de imagen, tablero Kanban y estados de carga y error. Puede avanzar con datos de prueba que respeten el contrato. |
| Backend | `supabase/migrations/`, `supabase/functions/` y configuración bajo `supabase/` | Esquema y RLS, análisis de imagen con Gemini desde la Edge Function, asignación determinista y validación de transiciones. |
| Compartido | `CONTRACT.md`, `AGENTS.md`, `.gitignore` y `README.md` | Coordinación y documentación de integración. Acordar los cambios antes de editar estos archivos. |

React, Vite y TypeScript vivirán en la raíz. El backend vivirá en `supabase/`. [CONTRACT.md](CONTRACT.md) fija tipos, nombres y operaciones para ambos agentes. El backend aplica las reglas de negocio y el frontend usa el resultado para presentar las acciones disponibles.

## Colaboración con Herdr y Git

- En la fase de implementación, cada agente empieza desde la misma revisión de `origin/main` y trabaja en su propio worktree y rama (`feat/frontend` o `feat/backend`). Cada sesión de Herdr opera en su worktree.
- Mantener los commits dentro de las rutas asignadas. Avisar al otro agente antes de tocar una ruta compartida o de cambiar una firma, tipo, nombre o comportamiento del contrato. Acordar el cambio y quién actualiza el contrato.
- Integrar desde `main` una rama a la vez, a cargo de la persona que coordina. Revisar el diff, conservar cambios ajenos y evitar `push --force`, `reset --hard` y modificaciones al worktree del otro agente.
- Antes de entregar, revisar `git status --short` y `git diff --check`. Al integrar, comprobar el recorrido de la demo, incluyendo una tarea que se desbloquea al completar su dependencia.
- Gemini se consume exclusivamente desde una Edge Function. `GEMINI_API_KEY` y la clave `service_role` son secretos del backend. React usa la URL de Supabase y su clave publicable. Excluir archivos de entorno locales y revisar lo que se va a commitear.
