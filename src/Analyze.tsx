import { ArrowLeft, ArrowRight, FileImage, ImagePlus, LoaderCircle, Play, UploadCloud, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api, describeError, errorCode, isDemo } from './api'
import { imageTypes, validateImage } from './contract'
import type { Board } from './contract'
import { ErrorNotice } from './components'
import type { InterfaceExample } from './examples'
import { ProjectExamples } from './ProjectExamples'
import { saveProjectPreview } from './projectPreviews'

export function Analyze({ example, onCreated }: { example?: InterfaceExample; onCreated: (board: Board) => void }) {
  const [image, setImage] = useState<File | null>(null)
  const [usingExample, setUsingExample] = useState(Boolean(example))
  const [preview, setPreview] = useState('')
  const [previewFailed, setPreviewFailed] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [operation, setOperation] = useState<'analyze' | 'example' | null>(null)
  const [error, setError] = useState('')
  const [showDemoAction, setShowDemoAction] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const selectedExample = usingExample ? example : undefined
  const imageName = selectedExample?.title ?? image?.name
  const previewUrl = selectedExample?.image ?? preview
  const busy = operation !== null

  useEffect(() => {
    if (!image) return
    const url = URL.createObjectURL(image)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [image])

  function select(file: File) {
    const issue = validateImage(file)
    setError(issue ?? '')
    setPreview('')
    setPreviewFailed(false)
    setShowDemoAction(false)
    setUsingExample(false)
    setImage(issue ? null : file)
  }

  async function createProject(action: () => Promise<Board>, operation: 'analyze' | 'example') {
    setError('')
    setShowDemoAction(false)
    setOperation(operation)
    try {
      onCreated(await action())
    } catch (error) {
      const code = errorCode(error)
      setShowDemoAction(code === 'gemini_quota' || code === 'gemini_unavailable')
      setError(describeError(error, 'No se pudo crear el proyecto.'))
    } finally {
      setOperation(null)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || (!image && !selectedExample)) return
    if (isDemo) return createProject(() => api.createExampleProject(), 'example')
    return createProject(async () => {
      let file = image
      if (!file) {
        if (!selectedExample) throw new Error('Selecciona una imagen para analizar.')
        const response = await fetch(selectedExample.image)
        if (!response.ok) throw new Error('No se pudo cargar la captura de ejemplo. Inténtalo de nuevo.')
        file = new File([await response.blob()], `${selectedExample.id}.png`, { type: 'image/png' })
      }
      const board = await api.analyze(file)
      await saveProjectPreview(board.project.id, file)
      return board
    }, 'analyze')
  }

  return (
    <div className="page analyze-page">
      <header className="project-heading">
        <span className="page-icon" aria-hidden="true"><ImagePlus size={26} strokeWidth={1.8} /></span>
        <div><h1>Nuevo proyecto</h1><p>Sube una captura de interfaz para generar un tablero con tareas, dependencias y responsables.</p></div>
      </header>
      <form className="panel analyze-form" onSubmit={submit} aria-labelledby="upload-title">
        <div className="panel-heading"><h2 id="upload-title">Imagen de la interfaz</h2></div>
        <input ref={input} type="file" accept={imageTypes.join(',')} hidden disabled={busy} onChange={event => {
          const file = event.currentTarget.files?.[0]
          if (file) select(file)
          event.currentTarget.value = ''
        }} />
        <div className={`dropzone${dragging ? ' is-dragging' : ''}${imageName ? ' has-image' : ''}`}
          onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true) }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
          onDrop={event => {
            event.preventDefault()
            setDragging(false)
            if (!busy && event.dataTransfer.files[0]) select(event.dataTransfer.files[0])
          }}>
          {imageName ? (
            <>
              {previewUrl && !previewFailed ? <img className="image-preview" src={previewUrl} alt={selectedExample?.alt ?? 'Vista previa de la interfaz'} onError={() => setPreviewFailed(true)} /> : <FileImage size={30} aria-hidden="true" />}
              <div className="file-row">
                <div><strong>{imageName}</strong><p>{image ? `${Math.max(1, Math.round(image.size / 1024))} KiB` : 'Captura de ejemplo'}</p></div>
                <button type="button" className="button button-small" onClick={() => input.current?.click()} disabled={busy}>Cambiar imagen</button>
                <button type="button" className="button button-small icon-button" aria-label="Quitar imagen" onClick={() => {
                  setImage(null)
                  setUsingExample(false)
                  setPreview('')
                  setError('')
                  setShowDemoAction(false)
                }} disabled={busy}><X size={17} /></button>
              </div>
            </>
          ) : (
            <>
              <span className="upload-icon"><UploadCloud size={24} aria-hidden="true" /></span>
              <strong>Arrastra una imagen aquí</strong>
              <p>PNG, JPEG o WebP de hasta 5 MiB</p>
              <button type="button" className="button" disabled={busy} onClick={() => input.current?.click()}>Seleccionar imagen</button>
            </>
          )}
        </div>
        {isDemo && <p className="analysis-note">Modo local. Al continuar se abre un tablero con tareas de ejemplo.</p>}
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {showDemoAction && <button className="button alternative-action" type="button" disabled={busy} onClick={() => void createProject(() => api.createExampleProject(), 'example')}>
          <Play size={16} aria-hidden="true" /> Abrir tablero de ejemplo
        </button>}
        {busy && <p className="analysis-note" role="status">{operation === 'example' ? 'Abriendo el tablero de ejemplo…' : 'Gemini está analizando la imagen y generando el plan…'}</p>}
        <div className="form-actions">
          <a className="button button-ghost" href="#/inicio"><ArrowLeft size={16} /> Volver al inicio</a>
          <button type="submit" className="button button-primary" disabled={!imageName || busy}>
            {operation === 'analyze' ? 'Generando…' : isDemo ? 'Abrir tablero de ejemplo' : 'Analizar con Gemini'}
            {operation === 'analyze' ? <LoaderCircle className="spin" size={17} /> : <ArrowRight size={17} />}
          </button>
        </div>
      </form>
      {!imageName && <ProjectExamples opening={busy} onOpen={() => void createProject(() => api.createExampleProject(), 'example')} />}
    </div>
  )
}
