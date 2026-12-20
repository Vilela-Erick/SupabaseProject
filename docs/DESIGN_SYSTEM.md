# Sistema de diseño de InWU

## Dirección visual

InWU utiliza una estética industrial y editorial. El fondo oscuro, la tipografía de alto contraste, las líneas finas y los detalles técnicos acompañan el flujo de planificación del producto. La marca es tipográfica y el acento verde ácido concentra la atención en acciones y estados activos.

## Paleta

Los colores base están centralizados en `src/styles.css`.

| Variable | Valor | Uso |
| --- | --- | --- |
| `--color-background` | `#151915` | Fondo principal. |
| `--color-accent` | `#D9FA76` | Acción principal, selección, foco y conexiones destacadas. |
| `--color-text` | `#F3F4EA` | Texto principal. |
| `--color-secondary` | `#78836C` | Trazos, nodos y detalles del plano. |
| `--color-surface` | `#303A2E` | Superficies secundarias y estados seleccionados. |

Las variables semánticas `--muted`, `--line`, `--panel` y `--accent-hover` complementan la paleta para jerarquía, límites y estados interactivos. El texto secundario usa un verde grisáceo más claro para mantener su legibilidad. Los indicadores del tablero conservan colores semánticos para advertencias, errores, éxito y habilidades.

## Tipografía

| Variable | Fuente | Uso |
| --- | --- | --- |
| `--font-display` | Space Grotesk | Marca y titulares. |
| `--font-interface` | IBM Plex Sans | Navegación, botones, formularios y lectura. |
| `--font-technical` | IBM Plex Mono | Etiquetas y referencias del diagrama. |

Las fuentes se distribuyen localmente con Fontsource y Vite. Space Grotesk emplea su variante variable para controlar el peso del titular. Los textos cuentan con fuentes de respaldo.

## Espaciado y geometría

La escala de espaciado `--space-1` a `--space-9` utiliza 4, 8, 12, 16, 24, 32, 48, 64 y 96 px. La landing combina esta escala con márgenes fluidos mediante `clamp()`. Las superficies del espacio de trabajo utilizan un radio común de 4 px. Los avatares conservan su forma circular.

## Inicio

La página de inicio tiene su propia cabecera, navegación y contenido principal. En pantallas de 1080 px o más, el titular se distribuye en tres líneas y su tamaño se ajusta al ancho de su columna. Los márgenes fluidos equilibran el titular con el diagrama SVG. La palabra «solas» y el botón «Crear proyecto» utilizan el acento de la marca. «Ver demo» accede al tablero de ejemplo mediante una acción secundaria.

El plano técnico incorpora una cuadrícula de baja intensidad, una interfaz en perspectiva y tarjetas con estados y perfiles responsables. Las capas desplazadas proporcionan profundidad y las conexiones animadas comunican la transferencia del diseño hacia las tareas. El gráfico se identifica como un flujo ilustrativo. Las tarjetas usan los estados cromáticos compartidos con el tablero.

En pantallas de hasta 850 px se utiliza una sola columna, primero el titular y las acciones, después el gráfico. En móviles se ajustan los tamaños de texto, márgenes y navegación. Los enlaces y botones son elementos nativos de HTML, poseen indicadores de foco y el gráfico proporciona título y descripción accesibles. La preferencia `prefers-reduced-motion` desactiva la animación del diagrama.

## Biblioteca de proyectos

La ruta `#/proyectos` muestra una cuadrícula adaptable de tarjetas con nombre, vista previa, cantidad de tareas, integrantes, avance y acceso a su tablero. El buscador filtra los nombres sin distinguir mayúsculas ni tildes. El estado vacío ofrece una acción para crear el primer proyecto o limpiar la búsqueda.

Las métricas se obtienen de los tableros devueltos por la API existente. El número de integrantes equivale a los responsables únicos asignados a tareas. El avance es el porcentaje de tareas completadas, con el mismo cálculo que el Kanban. Cada tarjeta vuelve a consultar sus datos al regresar a la biblioteca y dispone de estados de carga y error con reintento.

La vista previa de un tablero de ejemplo se obtiene de su captura original. Los nuevos análisis guardan una miniatura reducida en IndexedDB, vinculada al identificador del proyecto. Estas miniaturas están disponibles en el navegador donde se generaron. Los proyectos anteriores y aquellos cuya captura no está disponible muestran un marcador explícito. El almacenamiento visual es opcional para la creación del proyecto.

## Integración

El botón principal abre `#/analizar`. El acceso «Ver demo» abre el tablero de ejemplo existente. La ruta `#/proyectos` presenta la biblioteca, y `#/proyectos/:id` permite acceder al Kanban correspondiente. La demo y las capturas de ejemplo siguen accesibles desde «Nuevo proyecto». La biblioteca y el layout administrativo utilizan los tokens cromáticos y tipográficos comunes.

## Asistente de creación

`#/analizar` presenta un asistente compacto con cuatro pasos numerados en IBM Plex Mono. La etapa activa utiliza el borde verde ácido, las etapas visitadas permiten regresar y los pasos pendientes mantienen la jerarquía visual secundaria. Las áreas de edición usan superficies comunes, controles nativos, etiquetas visibles, validaciones y miniaturas. En pantallas pequeñas el indicador conserva sus cuatro columnas y los campos se apilan. La revisión reúne el resumen y los accesos de edición; el análisis rápido conserva el recorrido anterior. Véase [Creación de proyectos](PROJECT_CREATION.md) para las limitaciones y la propuesta de persistencia.
