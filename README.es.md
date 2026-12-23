# InWU 2.0

[English](README.md) | [Español](README.es.md)

Planificación de proyectos de software y gestión de tareas asistidas por IA, con React, PostgreSQL y Supabase.

## Descripción del proyecto

InWU transforma diseños de interfaces en planes de desarrollo que tienen en cuenta las dependencias entre tareas. Gemini propone las tareas, mientras que PostgreSQL gestiona la persistencia, la autorización, la asignación y las transiciones del flujo de trabajo. Creado originalmente para Supabase Builder Day, evolucionó hasta convertirse en un MVP desplegado para portafolio, centrado en la integridad de datos, la concurrencia y la recuperación de operaciones.

## Demo en vivo

**[Abrir InWU](https://inwu.vercel.app)** · [Repositorio de código fuente](https://github.com/Vilela-Erick/SupabaseProject)

Crea una cuenta o accede como invitado. El tablero de ejemplo permite explorar rápidamente las dependencias entre tareas sin generar un nuevo plan.

## Funcionalidades principales

- Asistente persistente de creación de proyectos en cuatro pasos y biblioteca para retomar borradores y planes.
- Autenticación con correo electrónico y contraseña, y vinculación de cuentas invitadas.
- Almacenamiento privado de hasta cinco diseños PNG, JPEG o WebP, de un máximo de 5 MiB cada uno.
- Planificación asistida por IA, asignación determinista y Kanban persistente con transiciones que respetan las dependencias.

## Stack tecnológico

| Capa | Tecnologías |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, CSS |
| Backend | Supabase Auth, PostgreSQL, PostgREST, Deno Edge Functions |
| Almacenamiento | Supabase Storage, SHA-256, validación con ImageMagick WASM |
| IA | Google Gemini API |
| Pruebas | Ejecutor de pruebas de Node.js, pruebas de integración SQL, sesiones independientes de PostgreSQL, pruebas HTTP y del navegador Chrome |
| Alojamiento | Vercel (frontend), Supabase Cloud (backend) |

## Arquitectura del sistema

```mermaid
flowchart LR
    UI["React SPA / servicios tipados"]
    Auth["Supabase Auth"]
    DB["PostgreSQL / RPCs / RLS"]
    Edge["Supabase Edge Functions"]
    Storage["Storage privado"]
    Gemini["Gemini API"]

    UI -->|"Sesión"| Auth
    UI -->|"JWT + lecturas / RPCs"| DB
    UI -->|"JWT + solicitudes de archivos / planes"| Edge
    UI -->|"Descargas autenticadas"| Storage
    Edge -->|"Verificar identidad"| Auth
    Edge -->|"RPCs restringidas"| DB
    Edge -->|"Operaciones de archivos"| Storage
    Edge -->|"Contexto validado del proyecto"| Gemini
```

El cliente compartido de Supabase y los servicios tipados gestionan las solicitudes del navegador. Las Edge Functions verifican la identidad de quienes realizan las solicitudes y coordinan las operaciones privilegiadas. PostgreSQL es la fuente de verdad del estado de los proyectos.

Consulta [Arquitectura](docs/ARCHITECTURE.md) y [Seguridad](docs/SECURITY.md) para conocer los flujos de solicitudes y los límites de confianza.

## Diseño de la base de datos

Once migraciones SQL versionadas definen siete tablas de aplicación: `projects`, `project_technologies`, `project_designs`, `project_members`, `workers`, `tasks` y `task_dependencies`. El UUID del proyecto se conserva desde el borrador hasta el plan finalizado. Las claves foráneas compuestas garantizan la propiedad de los recursos y las dependencias dentro del mismo proyecto. Las restricciones y los índices únicos garantizan la validez de los estados, la identidad de las solicitudes y el límite de diseños.

[Diagrama entidad-relación y detalles del esquema](docs/DATABASE.md) · [Registros de decisiones arquitectónicas](docs/adr/)

## Desafíos de ingeniería y soluciones

| Desafío | Implementación |
| --- | --- |
| Escrituras atómicas y control de concurrencia optimista | Las RPC transaccionales bloquean el borrador, comparan la revisión esperada y guardan las filas relacionadas de forma atómica. Un trigger incrementa la revisión. Ante un conflicto, se conservan las ediciones locales para resolverlo explícitamente. |
| Operaciones idempotentes | Los índices únicos acotados a su ámbito y los UUID estables de solicitud evitan duplicar la creación de borradores y las reservas de diseños coincidentes. Reintentar la generación de un plan finalizado devuelve su tablero persistido. |
| Propiedad y mínimo privilegio | Row-Level Security (RLS), las claves foráneas compuestas y la ejecución restringida de RPC protegen los recursos de cada propietario. Las credenciales privilegiadas permanecen en el servidor. |
| Coordinación entre base de datos y Storage | Las rutas generadas, los leases, la validación de bytes y los estados persistentes de archivos permiten recuperar operaciones de carga y eliminación interrumpidas. Eliminar un borrador requiere su limpieza física. |
| Fiabilidad de la IA y asignación | Un grafo de tareas validado y una finalización atómica protegida por lease evitan insertar tareas duplicadas. SQL ordena a los integrantes elegibles por coincidencia de habilidades, carga de trabajo activa en relación con su disponibilidad y, finalmente, UUID. |
| Integración del frontend | Los contratos tipados, los errores normalizados, los identificadores estables de operación y un coordinador compartido de mutaciones sincronizan borradores, diseños y revisiones. |

Los detalles de implementación están documentados en [RPC de borradores](docs/DRAFT_RPC.md) y [Almacenamiento privado de diseños](docs/DESIGN_STORAGE.md).

## Pruebas y validación

| Validación local | Resultado |
| --- | --- |
| Pruebas de frontend y servicios de persistencia | 63/63 aprobadas |
| Pruebas de los handlers de análisis y planificación | 21/21 aprobadas |
| Suites de pruebas SQL | 5/5 aprobadas |
| Escenarios de concurrencia de PostgreSQL | 2/2 aprobados |
| Suites de integración HTTP | 3/3 aprobadas |
| TypeScript y compilación de producción | Aprobados |
| Flujo integral en Chrome | Aprobado |

Las pruebas de frontend y análisis, así como la compilación, se repitieron el 23 de diciembre de 2026. Los resultados de SQL, HTTP y Chrome proceden de la regresión local del MVP registrada, utilizando Auth, PostgreSQL y Storage locales reales con respuestas controladas de Gemini. El frontend público devolvió HTTP 200 el 23 de diciembre. Los resultados de las pruebas funcionales anteriores corresponden al entorno local. Las pruebas se ejecutan manualmente mediante los comandos del repositorio.

[Reproducir las suites de pruebas](docs/LOCAL_DEVELOPMENT.md#validation) · [Historial de validación](docs/DEVELOPMENT_STATUS.md)

## Configuración del entorno de desarrollo local

Se requiere Node.js 24, npm, Docker y Supabase CLI (probada con la versión 3.7.0).

```bash
git clone https://github.com/Vilela-Erick/SupabaseProject.git
cd SupabaseProject
npm ci
supabase start
supabase migration up --local
```

Copia [`.env.example`](.env.example) a `.env.local` y configura los valores públicos de la instancia local de Supabase:

```dotenv
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_PUBLISHABLE_KEY=<local publishable or anon key>
```

Para la planificación real con IA, copia [el ejemplo de entorno de Edge Functions](supabase/functions/.env.example) a `supabase/functions/.env` y configura allí tu clave de la API de Gemini. Supabase proporciona las variables de su entorno de ejecución.

Inicia las Edge Functions y el frontend en terminales separadas:

```bash
supabase functions serve --no-verify-jwt
npm run dev -- --host 127.0.0.1 --port 5173
```

Abre [http://127.0.0.1:5173](http://127.0.0.1:5173). Dejar vacías ambas variables de entorno del frontend habilita el modo demo local.

Consulta [Desarrollo local](docs/LOCAL_DEVELOPMENT.md) para conocer la configuración de Windows/WSL, las variables de entorno y todos los comandos de validación.

## Despliegue en producción

La versión publicada registra 11 migraciones de base de datos aplicadas y tres Edge Functions desplegadas (`analyze-interface`, `project-designs` y `plan-project`) en Supabase Cloud.

- Aplica las migraciones en orden de versión tras realizar un respaldo y un dry run.
- Despliega las Edge Functions con las credenciales de Gemini del lado del servidor y configura Supabase Auth.
- Compila el frontend de Vercel con `npm run build`, publicando `dist/` con las dos variables públicas `VITE_SUPABASE_*`.

El [procedimiento de despliegue](docs/LOCAL_DEVELOPMENT.md#production-deployment) documenta los comandos y la lista de comprobaciones de funcionamiento.

## Limitaciones conocidas

- Este es un MVP de portafolio. La calidad de la respuesta y la disponibilidad de la IA dependen de Gemini, y las suites automatizadas utilizan respuestas controladas del proveedor.
- La recuperación de archivos y la eliminación interrumpida de borradores requieren reconciliación explícita. La limpieza programada en segundo plano queda como trabajo futuro.
- El guardado de borradores es explícito. La resolución de conflictos permite elegir la versión del servidor o conservar las ediciones propias, con una comprobación de revisión en el guardado posterior.
- Los integrantes de los proyectos y la asignación de tareas se limitan a un único propietario. Los integrantes representan trabajadores dentro del proyecto de ese propietario.
