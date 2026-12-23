import { FunctionsHttpError } from '@supabase/supabase-js'
import { validateImage } from '../contract.ts'
import {
  getSupabaseClient, invalidResponse, isRevision, PersistenceError, requireRevision, sameUuid, toPersistenceError, withSession,
} from './persistenceClient.ts'
import type { ClientProvider } from './persistenceClient.ts'
import type {
  DeletedDesign, DesignActionRequest, DesignContentType, DesignTarget, DiscardDraftInput,
  DiscardDraftRequest, DownloadDesignInput, DraftDiscardResult, ProjectDesignRow,
  ReadyDesign, ReconciledDesign, ReserveDesignInput, ReserveDesignRequest, UploadDesignInput, UploadDesignRequest,
} from './persistenceTypes.ts'

const bucket = 'inwu-project-designs'

export async function sha256File(file: Blob): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new PersistenceError('configuration', 'Web Crypto no está disponible en este contexto.', 'CRYPTO_UNAVAILABLE')
  }
  try {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    throw new PersistenceError('validation', 'No se pudo leer o calcular el SHA-256 del archivo.', 'FILE_READ_FAILED')
  }
}

function contentType(file: File): DesignContentType {
  const issue = validateImage(file)
  if (issue) throw new PersistenceError('validation', issue, 'INVALID_IMAGE')
  return file.type as DesignContentType
}

function uploadBody(request: UploadDesignRequest): FormData {
  const body = new FormData()
  body.append('action', request.action)
  body.append('project_id', request.project_id)
  body.append('design_id', request.design_id)
  body.append('image', request.image, request.image.name)
  return body
}

function checkedDesign(value: ProjectDesignRow, projectId: string): ProjectDesignRow {
  if (!sameUuid(value?.project_id, projectId) || typeof value.id !== 'string' ||
    typeof value.object_path !== 'string' || !['pending', 'ready', 'deleting', 'deleted'].includes(value.upload_state)) {
    throw invalidResponse()
  }
  return value
}

export function createDesignService(clientProvider: ClientProvider = getSupabaseClient) {
  async function invoke<T>(body: ReserveDesignRequest | FormData | DesignActionRequest | DiscardDraftRequest) {
    return withSession(clientProvider, async (client, accessToken) => {
      const { data, error, response } = await client.functions.invoke<T>('project-designs', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body,
      })
      if (error instanceof FunctionsHttpError) {
        const httpResponse: Response = error.context
        const payload: unknown = await httpResponse.json().catch(() => undefined)
        throw toPersistenceError(payload, httpResponse.status)
      }
      if (error) throw toPersistenceError(error, response?.status)
      if (data == null || !response) throw invalidResponse()
      return { data, status: response.status }
    })
  }

  async function act(request: DesignActionRequest): Promise<ProjectDesignRow> {
    const { data, status } = await invoke<ProjectDesignRow>(request)
    if (status !== 200 || !sameUuid(data.id, request.design_id)) throw invalidResponse()
    return checkedDesign(data, request.project_id)
  }

  return {
    async reserve(input: ReserveDesignInput): Promise<ProjectDesignRow> {
      const type = contentType(input.file)
      const request: ReserveDesignRequest = {
        action: 'reserve', project_id: input.project_id, request_id: input.request_id,
        original_name: input.file.name, content_type: type, byte_size: input.file.size,
        sha256: await sha256File(input.file),
      }
      const { data, status } = await invoke<ProjectDesignRow>(request)
      if (status !== 200 || !sameUuid(data.upload_request_id, input.request_id)) throw invalidResponse()
      return checkedDesign(data, input.project_id)
    },

    async upload(input: UploadDesignInput): Promise<ReadyDesign> {
      contentType(input.image)
      const { data, status } = await invoke<ReadyDesign>(uploadBody({ ...input, action: 'upload' }))
      if (status !== 200 || !sameUuid(data.id, input.design_id) || checkedDesign(data, input.project_id).upload_state !== 'ready') {
        throw invalidResponse()
      }
      return data
    },

    async delete(target: DesignTarget): Promise<DeletedDesign> {
      const design = await act({ ...target, action: 'delete' })
      if (design.upload_state !== 'deleted') throw invalidResponse()
      return { ...design, upload_state: 'deleted' }
    },

    async reconcile(target: DesignTarget): Promise<ReconciledDesign> {
      const design = await act({ ...target, action: 'reconcile' })
      if (design.upload_state === 'deleting') throw invalidResponse()
      return { ...design, upload_state: design.upload_state }
    },

    async deleteDraft(input: DiscardDraftInput): Promise<DraftDiscardResult> {
      requireRevision(input.expected_revision)
      const { data, status } = await invoke<DraftDiscardResult>({ ...input, action: 'delete_draft' })
      if (!sameUuid(data.project_id, input.project_id)) throw invalidResponse()
      if (status === 202 && data.deleted === false && data.pending === true) return data
      if (status === 200 && data.deleted === true && isRevision(data.revision)) return data
      throw invalidResponse()
    },

    async download(design: DownloadDesignInput): Promise<Blob> {
      if (design.upload_state !== 'ready') {
        throw new PersistenceError('conflict', 'El diseño todavía no está disponible para descargar.', 'DESIGN_NOT_READY')
      }
      return withSession(clientProvider, async client => {
        const { data, error } = await client.storage.from(bucket).download(design.object_path)
        if (error) throw toPersistenceError(error)
        if (!(data instanceof Blob)) throw invalidResponse()
        return data
      })
    },
  }
}

export const designService = createDesignService()
