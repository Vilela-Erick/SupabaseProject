import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { imageTypes } from './contract'
import { ErrorNotice } from './components'
import { MAX_DESIGNS } from './projectDraft'
import { designService } from './services/designService'
import { loadDesignPreview } from './designPreview'
import type { DesignEntry, DesignPhase } from './projectDesigns'
import type { useProjectDesigns } from './useProjectDesigns'

type Designs = ReturnType<typeof useProjectDesigns>
const phaseLabels: Record<DesignPhase, string> = {
  preparing: 'Preparando', uploading: 'Subiendo', saved: 'Guardado',
  pending: 'Pendiente', error: 'Error', deleting: 'Eliminando', recovering: 'Recuperando',
}

export function PrivateDesignCard({ entry, designs, blocked = false }: {
  entry: DesignEntry
  designs?: Designs
  blocked?: boolean
}) {
  const [preview, setPreview] = useState({ url: '', error: '' })
  const [retryPreview, setRetryPreview] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const row = entry.row
  const ready = row?.upload_state === 'ready'

  useEffect(() => {
    setPreview({ url: '', error: '' })
    if (!row || row.upload_state !== 'ready') return
    return loadDesignPreview({ ...row, upload_state: 'ready' }, designService.download, setPreview)
  }, [row?.id, row?.object_path, ready, retryPreview])

  const canRetry = entry.phase === 'error' || entry.phase === 'pending' || entry.phase === 'deleting'
  const needsFile = row?.upload_state === 'pending' && !entry.hasFile && entry.intent !== 'delete'
  return (
    <li className="wizard-design" data-design-state={entry.phase}>
      <div className="wizard-design-preview">
        {ready && preview.url && !preview.error
          ? <img src={preview.url} alt={`Vista previa de ${entry.name}`} onError={() => setPreview(current => ({ ...current, error: 'No se pudo mostrar la imagen.' }))} />
          : <span>{ready ? preview.error || 'Cargando vista previa…' : phaseLabels[entry.phase]}</span>}
      </div>
      <div className="wizard-design-details">
        <div>
          <strong>{entry.name}</strong>
          <small>{Math.max(1, Math.round(entry.size / 1024))} KiB</small>
          <span className={`wizard-design-status wizard-design-${entry.phase}`} role="status">{phaseLabels[entry.phase]}{entry.phase === 'deleting' && !designs?.busy ? ' · pendiente' : ''}</span>
        </div>
        {designs && <button type="button" className="button button-small icon-button" disabled={blocked || designs.busy}
          aria-label={`Eliminar ${entry.name}`} onClick={() => void designs.remove(entry.requestId)}><X size={17} aria-hidden="true" /></button>}
      </div>
      {(entry.error || preview.error || (designs && canRetry)) && <div className="wizard-design-recovery">
        {entry.error && <p className="field-hint">{entry.error}</p>}
        {preview.error && <button type="button" className="button button-small" onClick={() => setRetryPreview(value => value + 1)}>Reintentar vista previa</button>}
        {designs && canRetry && <button type="button" className="button button-small" disabled={blocked || designs.busy}
          onClick={() => void designs.retry(entry.requestId)}>{entry.intent === 'delete' || row?.upload_state === 'deleting' ? 'Reintentar eliminación' : 'Reintentar'}</button>}
        {designs && needsFile && <><input type="file" hidden ref={input} accept={imageTypes.join(',')} aria-label={`Seleccionar original de ${entry.name}`} onChange={event => {
          const file = event.currentTarget.files?.[0]
          if (file) void designs.attach(entry.requestId, file)
          event.currentTarget.value = ''
        }} /><button type="button" className="button button-small" disabled={blocked || designs.busy} onClick={() => input.current?.click()}>Seleccionar original</button></>}
      </div>}
    </li>
  )
}

export function ProjectDesignsStep({ designs, blocked }: { designs: Designs; blocked: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const disabled = blocked || designs.busy

  function accept(files: FileList | readonly File[]) {
    if (!disabled) void designs.add(Array.from(files))
  }

  return (
    <div className="wizard-fields">
      <input ref={input} type="file" accept={imageTypes.join(',')} multiple hidden
        aria-label="Seleccionar imágenes de diseño" onChange={event => {
          if (event.currentTarget.files) accept(event.currentTarget.files)
          event.currentTarget.value = ''
        }} />
      <div className={`dropzone wizard-dropzone${dragging ? ' is-dragging' : ''}`}
        onDragOver={event => { event.preventDefault(); if (!disabled) setDragging(true) }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
        onDrop={event => { event.preventDefault(); setDragging(false); accept(event.dataTransfer.files) }}>
        <strong>Arrastra tus diseños aquí</strong>
        <p>Hasta {MAX_DESIGNS} imágenes PNG, JPEG o WebP, de 5 MiB como máximo cada una.</p>
        <button type="button" className="button" disabled={disabled || designs.entries.length >= MAX_DESIGNS}
          onClick={() => input.current?.click()}><Plus size={17} aria-hidden="true" /> Seleccionar imágenes</button>
      </div>
      <p className="field-hint">Los diseños guardados se recuperan de Storage privado al reabrir el borrador. Para continuar, confirma todos los archivos pendientes.</p>
      <div className="wizard-list-heading">
        <h3>Diseños añadidos</h3><span className="wizard-count" role="status">{designs.entries.filter(entry => entry.phase === 'saved').length} guardados · {designs.entries.length} / {MAX_DESIGNS}</span>
      </div>
      {designs.entries.length ? <ul className="wizard-design-grid">{designs.entries.map(entry =>
        <PrivateDesignCard key={entry.requestId} entry={entry} designs={designs} blocked={blocked} />)}</ul> :
        <p className="wizard-empty">Añade al menos una imagen para continuar.</p>}
      {designs.errors.length > 0 && <ErrorNotice><ul className="wizard-errors">{designs.errors.map((error, index) => <li key={index}>{error}</li>)}</ul></ErrorNotice>}
    </div>
  )
}
