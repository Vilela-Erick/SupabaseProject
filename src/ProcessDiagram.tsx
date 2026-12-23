const illustrationTasks = [
  { y: 82, title: 'Maquetar interfaz', role: 'Frontend', initial: 'FE', state: 'Completada', tone: 'done' },
  { y: 210, title: 'Integrar API', role: 'Backend', initial: 'BE', state: 'En progreso', tone: 'active' },
  { y: 338, title: 'Validar flujos', role: 'QA', initial: 'QA', state: 'Por hacer', tone: 'pending' },
] as const

export function ProcessDiagram() {
  return (
    <figure className="process-figure">
      <svg className="process-diagram" viewBox="0 0 640 492" role="img" aria-labelledby="diagram-title diagram-description">
        <title id="diagram-title">De una interfaz a un equipo de desarrollo</title>
        <desc id="diagram-description">Flujo ilustrativo: una interfaz se transforma en tarjetas de tareas con estados de avance, asignadas a responsables de Frontend, Backend y QA.</desc>
        <defs>
          <pattern id="process-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M24 0H0V24" className="diagram-grid-line" fill="none" />
          </pattern>
          <marker id="process-arrow" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M0 0 6 3 0 6" fill="none" stroke="var(--color-secondary)" strokeWidth="1" />
          </marker>
        </defs>
        <rect x="1" y="1" width="638" height="490" fill="url(#process-grid)" opacity=".65" />
        <g className="diagram-frame">
          <path d="M1 22V1h22M617 1h22v22M639 470v21h-22M23 491H1v-21" />
          <path d="M22 56H616M291 56V462" strokeDasharray="3 8" />
        </g>
        <g className="diagram-stage-label">
          <text x="27" y="36">INTERFAZ</text>
          <text x="322" y="36">PLAN DE DESARROLLO</text>
        </g>

        <g className="diagram-plane">
          <path d="M13 343 234 274 301 363 81 437Z" />
          <path d="M13 343 81 437M57 329 125 423M101 316 169 408M145 302 213 393M190 288 257 378M234 274 301 363M30 366 250 295M47 391 267 318M64 414 284 340" />
        </g>

        <g className="diagram-connections">
          <path d="M236 246H280V133H322M280 261H322M280 389H322M280 133V389" markerEnd="url(#process-arrow)" />
          <path className="diagram-signal" d="M236 246H280V133H322" />
          <path className="diagram-signal diagram-signal-delayed" d="M236 246H280V261H322" />
          <path className="diagram-signal diagram-signal-last" d="M236 246H280V389H322" />
          <path d="M588 184V210M588 312V338" strokeDasharray="3 5" markerEnd="url(#process-arrow)" />
        </g>

        <g transform="translate(36 155) skewY(-13)">
          <rect className="diagram-depth" x="18" y="18" width="199" height="173" rx="3" />
          <rect className="diagram-depth" x="9" y="9" width="199" height="173" rx="3" />
          <rect className="diagram-surface" width="199" height="173" rx="3" />
          <path className="diagram-detail" d="M0 23H199M43 23V173" />
          <g className="diagram-muted-fill">
            <circle cx="12" cy="12" r="2.5" /><circle cx="21" cy="12" r="2.5" /><circle cx="30" cy="12" r="2.5" />
            <rect x="10" y="34" width="24" height="4" />
            <rect x="10" y="49" width="20" height="3" />
            <rect x="10" y="62" width="20" height="3" />
            <rect x="10" y="75" width="20" height="3" />
            <rect x="53" y="34" width="86" height="5" />
            <rect x="53" y="46" width="49" height="3" />
            <rect x="53" y="129" width="134" height="4" />
            <rect x="53" y="141" width="102" height="4" />
            <rect x="53" y="153" width="122" height="4" />
          </g>
          <rect className="diagram-highlight-box" x="53" y="62" width="86" height="53" rx="2" />
          <path className="diagram-accent-line" d="M61 103 77 83l14 11 15-19 24 28" />
          <circle className="diagram-accent-fill" cx="65" cy="74" r="3.5" />
          <rect className="diagram-detail" x="148" y="62" width="39" height="22" rx="2" />
          <rect className="diagram-detail" x="148" y="93" width="39" height="22" rx="2" />
          <path className="diagram-accent-line" d="M-6 14V-6H14M185-6h20v20M205 159v20h-20M14 179H-6v-20" />
        </g>

        <g className="diagram-accent-fill">
          <circle cx="236" cy="246" r="3.5" />
          <circle cx="280" cy="133" r="3" />
          <circle cx="280" cy="261" r="3" />
          <circle cx="280" cy="389" r="3" />
        </g>
        <g className="diagram-caption">
          <text x="37" y="372">Captura de diseño</text>
          <path d="M37 385h93" className="diagram-detail" strokeDasharray="3 5" />
        </g>

        {illustrationTasks.map(task => (
          <g key={task.title} transform={`translate(322 ${task.y})`} className={`diagram-task diagram-task-${task.tone}`}>
            <rect className="diagram-depth" x="8" y="8" width="280" height="102" rx="3" />
            <rect className="diagram-task-surface" width="280" height="102" rx="3" />
            <rect className="diagram-task-stripe" width="3" height="102" />
            <g className="diagram-task-status">
              <circle cx="19" cy="18" r="4" />
              <text x="30" y="22">{task.state}</text>
            </g>
            <text className="diagram-task-title" x="16" y="48">{task.title}</text>
            <path className="diagram-detail" d="M16 59H264" opacity=".45" />
            <circle className="diagram-avatar" cx="29" cy="80" r="12" />
            <text className="diagram-avatar-text" x="29" y="84" textAnchor="middle">{task.initial}</text>
            <text className="diagram-node-label" x="48" y="85">{task.role}</text>
            {task.tone === 'done' && <path className="diagram-detail" d="m249 77 5 5 9-10" />}
          </g>
        ))}
        <g className="diagram-caption">
          <path className="diagram-accent-line" d="M27 463h21" />
          <text x="57" y="467">Asignación</text>
          <path className="diagram-detail" d="M322 463h22" strokeDasharray="3 5" />
          <text x="352" y="467">Dependencia</text>
        </g>
      </svg>
      <figcaption className="process-caption">Flujo ilustrativo · Interfaz, tareas y responsables</figcaption>
    </figure>
  )
}
