import { ArrowLeft, ArrowRight, FileImage, ImagePlus, LoaderCircle, UploadCloud, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { api, describeError, isDemo } from './api'
import { imageTypes, validateImage } from './contract'
import type { Board } from './contract'
import { ErrorNotice } from './components'

export function Analyze({ onCreated }: { onCreated: (board: Board) => void }) {
  const [image, setImage] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [previewFailed, setPreviewFailed] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)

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
    setImage(issue ? null : file)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!image || analyzing) return
    setError('')
    setAnalyzing(true)
    try {
      onCreated(await api.analyze(image))
    } catch (error) {
      setError(describeError(error, 'No se pudo crear el proyecto.'))
    } finally {
      setAnalyzing(false)
    }
  }

  return (
    <div className="page analyze-page">
      <header className="project-heading">
        <span className="page-icon" aria-hidden="true"><ImagePlus size={26} strokeWidth={1.8} /></span>
        <div><h1>Nuevo proyecto</h1><p>Sube una captura de interfaz para generar un tablero con tareas, dependencias y responsables.</p></div>
      </header>
      <form className="panel analyze-form" onSubmit={submit} aria-labelledby="upload-title">
        <div className="panel-heading"><h2 id="upload-title">Imagen de la interfaz</h2></div>
        <input ref={input} type="file" accept={imageTypes.join(',')} hidden disabled={analyzing} onChange={event => {
          const file = event.currentTarget.files?.[0]
          if (file) select(file)
          event.currentTarget.value = ''
        }} />
        <div className={`dropzone${dragging ? ' is-dragging' : ''}${image ? ' has-image' : ''}`}
          onDragOver={event => { event.preventDefault(); if (!analyzing) setDragging(true) }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
          onDrop={event => {
            event.preventDefault()
            setDragging(false)
            if (!analyzing && event.dataTransfer.files[0]) select(event.dataTransfer.files[0])
          }}>
          {image ? (
            <>
              {preview && !previewFailed ? <img className="image-preview" src={preview} alt="Vista previa de la interfaz" onError={() => setPreviewFailed(true)} /> : <FileImage size={30} aria-hidden="true" />}
              <div className="file-row">
                <div><strong>{image.name}</strong><p>{Math.max(1, Math.round(image.size / 1024))} KiB</p></div>
                <button type="button" className="button button-small" onClick={() => input.current?.click()} disabled={analyzing}>Cambiar imagen</button>
                <button type="button" className="button button-small icon-button" aria-label="Quitar imagen" onClick={() => { setImage(null); setPreview(''); setError('') }} disabled={analyzing}><X size={17} /></button>
              </div>
            </>
          ) : (
            <>
              <span className="upload-icon"><UploadCloud size={24} aria-hidden="true" /></span>
              <strong>Arrastra una imagen aquí</strong>
              <p>PNG, JPEG o WebP de hasta 5 MiB</p>
              <button type="button" className="button" onClick={() => input.current?.click()}>Seleccionar imagen</button>
            </>
          )}
        </div>
        {isDemo && <p className="analysis-note">Modo demo. La imagen se usa para probar la carga y el tablero se genera con tareas de ejemplo.</p>}
        {error && <ErrorNotice>{error}</ErrorNotice>}
        {analyzing && <p className="analysis-note" role="status">{isDemo ? 'Preparando el tablero de ejemplo…' : 'Gemini está analizando la imagen y generando el plan…'}</p>}
        <div className="form-actions">
          <a className="button button-ghost" href="#/proyectos"><ArrowLeft size={16} /> Volver a proyectos</a>
          <button type="submit" className="button button-primary" disabled={!image || analyzing}>
            {analyzing ? 'Generando…' : isDemo ? 'Generar tablero de ejemplo' : 'Analizar con Gemini'}
            {analyzing ? <LoaderCircle className="spin" size={17} /> : <ArrowRight size={17} />}
          </button>
        </div>
      </form>
    </div>
  )
}
