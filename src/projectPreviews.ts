const databaseName = 'inwu-project-previews'
const storeName = 'previews'

function openPreviews(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Almacenamiento de imágenes ocupado.'))
  })
}

export async function saveProjectPreview(projectId: string, image: Blob) {
  // A preview is optional; storage or decoding errors must never affect project creation.
  try {
    const bitmap = await createImageBitmap(image)
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 720 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (context) context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    if (!context) return
    const thumbnail = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', .85))
    if (!thumbnail) return

    const database = await openPreviews()
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(storeName, 'readwrite')
        transaction.objectStore(storeName).put(thumbnail, projectId)
        transaction.oncomplete = () => resolve()
        transaction.onabort = () => reject(transaction.error)
        transaction.onerror = () => reject(transaction.error)
      })
    } finally {
      database.close()
    }
  } catch {
    // Projects remain accessible when the browser cannot save a thumbnail.
  }
}

export async function getProjectPreview(projectId: string): Promise<Blob | undefined> {
  try {
    const database = await openPreviews()
    try {
      return await new Promise<Blob | undefined>((resolve, reject) => {
        const request = database.transaction(storeName).objectStore(storeName).get(projectId)
        request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : undefined)
        request.onerror = () => reject(request.error)
      })
    } finally {
      database.close()
    }
  } catch {
    return undefined
  }
}
