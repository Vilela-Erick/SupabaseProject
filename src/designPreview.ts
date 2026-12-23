import type { ReadyDesign } from './services/persistenceTypes.ts'

export type PreviewResult = { url: string; error: string }

// The consumer owns the URL, and an asynchronous download that finishes after
// disposal cannot create a URL or update the unmounted visual component.
export function loadDesignPreview(
  row: ReadyDesign,
  download: (row: ReadyDesign) => Promise<Blob>,
  onResult: (result: PreviewResult) => void,
  urls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL,
): () => void {
  let active = true
  let url = ''
  void download(row).then(blob => {
    if (!active) return
    url = urls.createObjectURL(blob)
    onResult({ url, error: '' })
  }).catch(() => {
    if (active) onResult({ url: '', error: 'No se pudo descargar la vista previa.' })
  })
  return () => {
    active = false
    if (url) urls.revokeObjectURL(url)
  }
}
