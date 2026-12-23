# InWU 2.0 — Capa de servicios de persistencia

Bloque 4.5.1. Entrega para revisión técnica.

**Rama de Git** — `feat/project-persistence`

**Commit de partida** — `fbf65b2`

## Arquitectura y decisiones

- El singleton perezoso `getSupabaseClient` conserva el mismo cliente, la misma configuración pública y la misma sesión que utiliza la API anterior. `api.connect()` sigue siendo responsable de establecer la sesión anónima.
- Las instancias `draftService` y `designService` están disponibles para el consumidor futuro. Las factorías aceptan un proveedor de cliente para las pruebas, sin dependencias de React.
- Los argumentos de las RPC usan sus nombres SQL. El consumidor proporciona las claves idempotentes, la revisión esperada y los UUID estables de integrantes. Los valores por defecto de creación pertenecen al backend.
- `get_project_draft` devuelve el borrador completo con tecnologías, miembros, diseños activos y metadatos de descarte. Los valores de paso persistido son 1 a 4; la futura integración deberá adaptar el paso local del asistente, que utiliza índices 0 a 3.
- La reserva calcula SHA-256 sobre los bytes mediante Web Crypto y envía nombre, MIME, tamaño y clave de solicitud. El archivo se envía después como multipart con su nombre original. La validación confiable del contenido corresponde al backend.
- `PersistenceError` conserva el SQLSTATE, estado HTTP, detalles estructurados, motivo y revisión actual cuando existen. Un conflicto IW409 se puede distinguir de un error de validación o red incluso si PostgREST utiliza un estado HTTP genérico.
- `draftService.delete` realiza la eliminación directa. Si el backend devuelve IW409 con `designs_associated`, el consumidor decidirá invocar `designService.deleteDraft` con la revisión correspondiente. El resultado de HTTP 202 es una unión discriminada con `deleted: false, pending: true`; otro intento debe ser explícito.
- Las descargas usan SDK Storage con la sesión del usuario, la ruta canónica y el estado ready; retornan un Blob. La política RLS comprueba la autorización. Las vistas futuras podrán construir y liberar sus propias URL Blob.
- El cliente rechaza revisiones no representables de manera exacta como enteros seguros de JavaScript. Las respuestas se verifican en los campos de control relevantes, en particular estados, revisión y resultado de descarte. Los tipos reflejan las filas SQL.

## Operaciones disponibles

| Servicio | Método | Resultado |
| --- | --- | --- |
| Borradores | create(args) | Borrador completo |
| Borradores | get(args) | Borrador completo |
| Borradores | update(args) | Borrador completo con revisión vigente |
| Borradores | delete(args) | Resultado de eliminación directa |
| Diseños | reserve(input) | Fila reservada, incluso una reserva existente |
| Diseños | upload(input) | Fila ready |
| Diseños | delete(target) | Fila deleted |
| Diseños | reconcile(target) | Fila pending, ready o deleted |
| Diseños | deleteDraft(input) | Borrador eliminado o eliminación pendiente |
| Diseños | download(design) | Blob de la imagen autorizada |

## Validaciones ejecutadas

| Validación | Resultado |
| --- | --- |
| Nuevos tests de servicios (SDK real, fetch controlado) | 15/15 |
| Tests anteriores del asistente | 9/9 |
| Tests del análisis | 19/19 |
| Migraciones locales registradas | 9/9 |
| SQL de Kanban, persistencia, RPC y Storage | 4/4 suites aprobadas |
| Concurrencia PostgreSQL | 2/2 escenarios aprobados |
| Integración HTTP anterior de borradores y Storage | 2/2 suites aprobadas |
| Prueba puntual con los servicios nuevos contra Supabase local | Aprobada |
| TypeScript de los servicios y del archivo de pruebas | Aprobado |
| Compilación Vite | Aprobada (286,11 kB del JS demo) |

La prueba puntual real creó un borrador con una cuenta anónima temporal, lo recuperó y actualizó, reservó y subió dashboard.png, comprobó SHA-256 de la descarga, reconcilió, eliminó el diseño y completó el descarte. También eliminó un segundo borrador sin diseños usando la RPC directa. Se limpiaron las cuentas temporales.

Comandos reproducibles para las pruebas versionadas:

```powershell
npm.cmd run test:frontend
node --experimental-transform-types --test supabase/tests/analysis.test.ts
& .\supabase\tests\run_project_draft_api.ps1
& .\supabase\tests\run_project_design_api.ps1
npm.cmd run build
```

## Alcance pendiente

- El asistente y la biblioteca todavía necesitan usar los servicios en sus flujos visuales; su estado local previo se conserva.
- El consumidor deberá conservar UUID, refrescar la revisión después de cada mutación de diseños y decidir cómo reconciliar conflictos o retomar un descarte pendiente. Las operaciones con una respuesta perdida pueden haber sido completadas por el servidor.
- Web Crypto requiere un contexto seguro compatible, como HTTPS o localhost. El hash se calcula en memoria, con el límite de archivo aplicado por el servicio de reserva.
- La reconciliación del backend continúa siendo manual. Las reservas y objetos de sesiones perdidas siguen sujetos a las limitaciones del bloque 4.4.
- El modo demo conserva su API local. Los servicios de persistencia dependen de una sesión Supabase configurada.

## Código fuente

Se incluyen íntegramente los nuevos archivos y los archivos de código o configuración modificados.

### 1. supabase.ts

**Ruta relativa** — `src/supabase.ts`

**Ruta absoluta** — `C:\Users\LENOVO\Downloads\SupabaseProject\src\supabase.ts`

Cliente Supabase único y tipos de las RPC y tablas.

```typescript
import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Board, TaskStatus, Worker } from './contract.ts'
import type {
  CreateDraftArgs, DeleteDraftArgs, DraftDeleted, DraftResponse, GetDraftArgs,
  ProjectDesignRow, ProjectRow, UpdateDraftArgs,
} from './services/persistenceTypes.ts'

const url = typeof import.meta.env === 'undefined' ? undefined : import.meta.env.VITE_SUPABASE_URL?.trim()
const key = typeof import.meta.env === 'undefined' ? undefined : import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const isDemo = !url && !key

type WorkerDetails = Pick<Worker, 'name' | 'skills'>
type Table<Row, Insert = never, Update = never> = { Row: Row; Insert: Insert; Update: Update; Relationships: [] }

export type Database = {
  public: {
    Tables: {
      workers: Table<Worker, WorkerDetails, WorkerDetails>
      projects: Table<ProjectRow>
      project_designs: Table<ProjectDesignRow>
    }
    Views: Record<never, never>
    Functions: {
      get_project_board: { Args: { p_project_id: string }; Returns: Board }
      set_task_status: { Args: { p_task_id: string; p_status: TaskStatus }; Returns: Board }
      create_example_project: { Args: Record<never, never>; Returns: Board }
      create_project_draft: { Args: CreateDraftArgs; Returns: DraftResponse }
      get_project_draft: { Args: GetDraftArgs; Returns: DraftResponse }
      update_project_draft: { Args: UpdateDraftArgs; Returns: DraftResponse }
      delete_project_draft: { Args: DeleteDraftArgs; Returns: DraftDeleted }
    }
  }
}

let client: SupabaseClient<Database> | undefined

export function getSupabaseClient(): SupabaseClient<Database> {
  if (!url || !key) throw new Error('Configura la URL de Supabase y su clave publicable para conectarte.')
  return client ??= createClient<Database>(url, key)
}
```

### 2. persistenceTypes.ts

**Ruta relativa** — `src/services/persistenceTypes.ts`

**Ruta absoluta** — `C:\Users\LENOVO\Downloads\SupabaseProject\src\services\persistenceTypes.ts`

Contratos de borradores, diseños, solicitudes, revisiones y descartes.

```typescript
import type { Project, Skill } from '../contract.ts'

export type Revision = number
export type PlanningState = 'draft' | 'planning' | 'planned'
export type DraftWizardStep = 1 | 2 | 3 | 4
export type DesignState = 'pending' | 'ready' | 'deleting' | 'deleted'
export type DesignContentType = 'image/png' | 'image/jpeg' | 'image/webp'

export type ProjectRow = Project & {
  is_example: boolean
  description: string | null
  objective: string | null
  planning_state: PlanningState
  wizard_step: DraftWizardStep
  draft_request_id: string | null
  updated_at: string
  revision: Revision
  discard_revision: Revision | null
}

export type DraftMemberInput = {
  id: string
  worker_id?: string | null
  name: string
  skills: Skill[]
  availability_hours: number
}

export type ProjectMemberRow = DraftMemberInput & {
  project_id: string
  owner_id: string
  worker_id: string | null
  created_at: string
  updated_at: string
}

export type ProjectDesignRow = {
  id: string
  project_id: string
  owner_id: string
  upload_request_id: string
  position: 0 | 1 | 2 | 3 | 4
  original_name: string
  content_type: DesignContentType
  byte_size: number
  sha256: string
  object_path: string
  upload_state: DesignState
  created_at: string
  updated_at: string
  confirmed_at: string | null
  deleted_at: string | null
  reservation_expires_at: string
  lease_token: string | null
  lease_until: string | null
  lease_kind: 'upload' | 'reconcile' | 'delete' | null
  purge_after: string | null
}

export type DraftResponse = {
  project: ProjectRow & { planning_state: 'draft' }
  technologies: string[]
  members: ProjectMemberRow[]
  designs: ProjectDesignRow[]
}

type DraftInfoArgs = {
  p_title: string
  p_description: string | null
  p_objective: string | null
  p_wizard_step: DraftWizardStep
  p_technologies: string[]
  p_members: DraftMemberInput[]
}

export type CreateDraftArgs = { p_request_id: string; p_title: string } &
  Partial<Omit<DraftInfoArgs, 'p_title'>>
export type GetDraftArgs = { p_project_id: string }
export type DeleteDraftArgs = GetDraftArgs & { p_expected_revision: Revision }
export type UpdateDraftArgs = DeleteDraftArgs & DraftInfoArgs

export type DraftDeleted = {
  project_id: string
  revision: Revision
  deleted: true
}

export type DraftDeletionPending = {
  project_id: string
  deleted: false
  pending: true
}

export type DraftDiscardResult = DraftDeleted | DraftDeletionPending

export type ReserveDesignInput = {
  project_id: string
  request_id: string
  file: File
}

export type ReserveDesignRequest = {
  action: 'reserve'
  project_id: string
  request_id: string
  original_name: string
  content_type: DesignContentType
  byte_size: number
  sha256: string
}

export type DesignTarget = { project_id: string; design_id: string }
export type UploadDesignInput = DesignTarget & { image: File }
export type UploadDesignRequest = UploadDesignInput & { action: 'upload' }
export type DesignActionRequest = DesignTarget & { action: 'delete' | 'reconcile' }
export type DiscardDraftInput = { project_id: string; expected_revision: Revision }
export type DiscardDraftRequest = DiscardDraftInput & { action: 'delete_draft' }

export type ReadyDesign = ProjectDesignRow & { upload_state: 'ready' }
export type DeletedDesign = ProjectDesignRow & { upload_state: 'deleted' }
export type ReconciledDesign = ProjectDesignRow & { upload_state: 'ready' | 'pending' | 'deleted' }
export type DownloadDesignInput = Pick<ProjectDesignRow, 'object_path' | 'upload_state'>
```

### 3. persistenceClient.ts

**Ruta relativa** — `src/services/persistenceClient.ts`

**Ruta absoluta** — `C:\Users\LENOVO\Downloads\SupabaseProject\src\services\persistenceClient.ts`

Sesión existente, errores tipados, revisiones y normalización de respuestas de error.

```typescript
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseClient } from '../supabase.ts'
import type { Database } from '../supabase.ts'
import type { Revision } from './persistenceTypes.ts'

export type PersistenceErrorKind =
  | 'authentication' | 'permission' | 'conflict' | 'validation' | 'not_found'
  | 'network' | 'server' | 'configuration' | 'protocol'

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

function parseDetails(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

export function isRevision(value: unknown): value is Revision {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

export class PersistenceError extends Error {
  readonly kind: PersistenceErrorKind
  readonly code: string
  readonly status?: number
  readonly details: unknown
  readonly reason?: string
  readonly currentRevision?: Revision

  constructor(kind: PersistenceErrorKind, message: string, code: string, status?: number, details?: unknown) {
    super(message)
    this.name = 'PersistenceError'
    this.kind = kind
    this.code = code
    this.status = status
    this.details = parseDetails(details)
    const metadata = record(this.details)
    if (typeof metadata.reason === 'string') this.reason = metadata.reason
    if (isRevision(metadata.current_revision)) this.currentRevision = metadata.current_revision
  }
}

function numericStatus(value: unknown): number | undefined {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && /^\d{3}$/.test(value)) return Number(value)
}

function classifyError(code: string | undefined, status: number | undefined, name: unknown, fallback: PersistenceErrorKind): PersistenceErrorKind {
  // SQLSTATE takes precedence over PostgREST's generic HTTP status.
  if (code === 'IW401' || name === 'AuthSessionMissingError') return 'authentication'
  if (code === 'IW404' || code === 'NoSuchKey') return 'not_found'
  if (code === 'IW409' || code === '40P01' || code === '40001') return 'conflict'
  if (code === 'IW422') return 'validation'
  if (code === 'AccessDenied') return 'permission'
  if (status === 0 || name === 'FunctionsFetchError' || name === 'AuthRetryableFetchError' ||
    name === 'TypeError' || name === 'AbortError' || name === 'StorageUnknownError') return 'network'
  if (name === 'FunctionsRelayError' || (typeof status === 'number' && status >= 500)) return 'server'
  if (fallback === 'authentication') return 'authentication'
  if (status === 401 || code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303') return 'authentication'
  if (status === 403) return 'permission'
  if (status === 404) return 'not_found'
  if (status === 409) return 'conflict'
  if (status === 400 || status === 413 || status === 422) return 'validation'
  if (name === 'SyntaxError') return 'protocol'
  return fallback
}

const fallbackMessages: Record<PersistenceErrorKind, string> = {
  authentication: 'Se requiere una sesión válida de Supabase.',
  permission: 'No tienes permiso para realizar esta operación.',
  conflict: 'La operación entra en conflicto con el estado actual del proyecto.',
  validation: 'Los datos de la solicitud no son válidos.',
  not_found: 'El recurso no está disponible.',
  network: 'No se pudo contactar con Supabase. Comprueba tu conexión.',
  server: 'El servicio de persistencia no pudo completar la operación.',
  configuration: 'Configura la URL de Supabase y su clave publicable.',
  protocol: 'El servicio devolvió una respuesta inesperada.',
}

export function toPersistenceError(
  error: unknown, status?: number, fallback: PersistenceErrorKind = 'server',
): PersistenceError {
  if (error instanceof PersistenceError) return error
  const value = record(error)
  const httpStatus = status ?? numericStatus(value.status)
  // Storage may include a more precise statusCode in a generic HTTP 400.
  const effectiveStatus = numericStatus(value.statusCode) ?? httpStatus
  const code = typeof value.code === 'string' && value.code ? value.code : undefined
  const kind = classifyError(code, effectiveStatus, value.name, fallback)
  const message = kind !== 'network' && typeof value.message === 'string' && value.message
    ? value.message : fallbackMessages[kind]
  return new PersistenceError(kind, message, code ?? kind.toUpperCase(), httpStatus,
    kind === 'network' ? undefined : value.details)
}

export function invalidResponse(): PersistenceError {
  return new PersistenceError('protocol', fallbackMessages.protocol, 'INVALID_RESPONSE')
}

export function sameUuid(value: unknown, expected: string): boolean {
  return typeof value === 'string' && value.toLowerCase() === expected.toLowerCase()
}

export function requireRevision(revision: Revision): void {
  if (!isRevision(revision)) {
    throw new PersistenceError('validation', 'La revisión esperada no es válida.', 'IW422')
  }
}

export type PersistenceClient = SupabaseClient<Database>
export type ClientProvider = () => PersistenceClient

export async function withSession<T>(provider: ClientProvider, action: (client: PersistenceClient, accessToken: string) => Promise<T>): Promise<T> {
  let client: PersistenceClient
  try {
    client = provider()
  } catch (error) {
    throw toPersistenceError(error, undefined, 'configuration')
  }

  let session: Session | null
  try {
    const { data, error } = await client.auth.getSession()
    if (error) throw error
    session = data.session
  } catch (error) {
    throw toPersistenceError(error, undefined, 'authentication')
  }
  if (!session) throw new PersistenceError('authentication', fallbackMessages.authentication, 'IW401')

  try {
    return await action(client, session.access_token)
  } catch (error) {
    throw toPersistenceError(error)
  }
}

export { getSupabaseClient }
```

### 4. draftService.ts

**Ruta relativa** — `src/services/draftService.ts`

**Ruta absoluta** — `C:\Users\LENOVO\Downloads\SupabaseProject\src\services\draftService.ts`

Operaciones de creación, recuperación, guardado y eliminación directa de borradores.

```typescript
import {
  getSupabaseClient, invalidResponse, isRevision, requireRevision, sameUuid, toPersistenceError, withSession,
} from './persistenceClient.ts'
import type { ClientProvider } from './persistenceClient.ts'
import type {
  CreateDraftArgs, DeleteDraftArgs, DraftDeleted, DraftResponse, GetDraftArgs, UpdateDraftArgs,
} from './persistenceTypes.ts'

function unwrap<T>(result: { data: T | null; error: unknown; status: number }): T {
  if (result.error) throw toPersistenceError(result.error, result.status)
  if (result.data == null) throw invalidResponse()
  return result.data
}

function checkedDraft(draft: DraftResponse): DraftResponse {
  if (draft.project?.planning_state !== 'draft' || !isRevision(draft.project.revision) ||
    !Array.isArray(draft.technologies) || !Array.isArray(draft.members) || !Array.isArray(draft.designs)) {
    throw invalidResponse()
  }
  return draft
}

export function createDraftService(clientProvider: ClientProvider = getSupabaseClient) {
  return {
    create(args: CreateDraftArgs): Promise<DraftResponse> {
      return withSession(clientProvider, async client =>
        checkedDraft(unwrap(await client.rpc('create_project_draft', args))))
    },

    get(args: GetDraftArgs): Promise<DraftResponse> {
      return withSession(clientProvider, async client =>
        checkedDraft(unwrap(await client.rpc('get_project_draft', args))))
    },

    async update(args: UpdateDraftArgs): Promise<DraftResponse> {
      requireRevision(args.p_expected_revision)
      return withSession(clientProvider, async client =>
        checkedDraft(unwrap(await client.rpc('update_project_draft', args))))
    },

    async delete(args: DeleteDraftArgs): Promise<DraftDeleted> {
      requireRevision(args.p_expected_revision)
      return withSession(clientProvider, async client => {
        const result = unwrap(await client.rpc('delete_project_draft', args))
        if (result.deleted !== true || !sameUuid(result.project_id, args.p_project_id) || !isRevision(result.revision)) {
          throw invalidResponse()
        }
        return result
      })
    },
  }
}

export const draftService = createDraftService()
```

### 5. designService.ts

**Ruta relativa** — `src/services/designService.ts`

**Ruta absoluta** — `C:\Users\LENOVO\Downloads\SupabaseProject\src\services\designService.ts`

Reserva, SHA-256, subida multipart, reconciliación, eliminación, descarte y descarga privada.

```typescript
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
```

### 6. api.ts

**Ruta relativa** — `src/api.ts`

**Ruta absoluta** — `C:\Users\LENOVO\Downloads\SupabaseProject\src\api.ts`

API existente adaptada para reutilizar el cliente compartido.

```typescript
import { FunctionsHttpError } from '@supabase/supabase-js'
import type { Board, Project, Skill, TaskStatus, Worker } from './contract'
import { demoApi } from './demo'
import { getSupabaseClient as supabase, isDemo } from './supabase'

export { isDemo } from './supabase'

export interface InwuApi {
  connect(): Promise<void>
  listWorkers(): Promise<Worker[]>
  registerWorker(name: string, skills: Skill[]): Promise<Worker>
  updateWorker(id: string, name: string, skills: Skill[]): Promise<Worker>
  removeWorker(id: string): Promise<void>
  listProjects(): Promise<Project[]>
  getBoard(projectId: string): Promise<Board>
  analyze(image: File): Promise<Board>
  createExampleProject(): Promise<Board>
  setStatus(taskId: string, status: TaskStatus): Promise<Board>
}

const errorMessages: Record<string, string> = {
  invalid_image: 'El servicio rechazó la imagen. Usa un PNG, JPEG o WebP de hasta 5 MiB.',
  unauthenticated: 'La sesión no está disponible. Recarga la página e inténtalo de nuevo.',
  analysis_failed: 'Gemini no pudo generar un plan válido. Inténtalo de nuevo o elige otra imagen.',
  gemini_quota: 'Gemini alcanzó su cuota. Puedes probar la demo instantánea o volver a intentarlo más tarde.',
  gemini_unavailable: 'Gemini no está disponible en este momento. Puedes probar la demo instantánea o volver a intentarlo más tarde.',
  internal_error: 'El servicio no pudo guardar el análisis. Inténtalo de nuevo en unos minutos.',
  IW404: 'El proyecto o la tarea ya no está disponible.',
  IW409: 'Completa las dependencias antes de mover esta tarea.',
  IW422: 'El cambio de estado no está disponible. Revisa el estado actual de la tarea.',
}

export function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error && 'code' in error && typeof error.code === 'string') {
    return error.code
  }
}

export function describeError(error: unknown, fallback: string) {
  const code = errorCode(error)
  if (code && Object.hasOwn(errorMessages, code)) return errorMessages[code]
  return error instanceof Error ? error.message : fallback
}

function httpMessage(status: number) {
  switch (status) {
    case 400: return 'El servicio rechazó la solicitud de análisis (HTTP 400).'
    case 401:
    case 403: return 'El servicio rechazó la sesión. Recarga la página e inténtalo de nuevo.'
    case 404: return 'La función de análisis no está disponible (HTTP 404).'
    case 413: return 'El servicio rechazó el tamaño de la imagen (HTTP 413).'
    case 429: return 'El servicio recibió demasiadas solicitudes. Espera un momento y vuelve a intentarlo.'
    default: return `No se pudo completar el análisis (HTTP ${status}).`
  }
}

function createRemoteApi(): InwuApi {
  return {
    async connect() {
      const { auth } = supabase()
      const { data, error } = await auth.getSession()
      if (error) throw error
      if (data.session) return

      const result = await auth.signInAnonymously()
      if (result.error || !result.data.session) {
        throw new Error('No se pudo iniciar la sesión anónima de Supabase. Comprueba la configuración de Auth.')
      }
    },

    async listWorkers() {
      const { data, error } = await supabase().from('workers').select()
        .order('created_at').order('id')
      if (error) throw error
      return data
    },

    async registerWorker(name, skills) {
      const { data, error } = await supabase().from('workers').insert({ name: name.trim(), skills })
        .select().single()
      if (error) throw error
      return data
    },

    async updateWorker(id, name, skills) {
      const { data, error } = await supabase().from('workers')
        .update({ name: name.trim(), skills }).eq('id', id).select().single()
      if (error) throw error
      return data
    },

    async removeWorker(id) {
      const { error } = await supabase().from('workers').delete().eq('id', id).select('id').single()
      if (error) throw error
    },

    async listProjects() {
      const { data, error } = await supabase().from('projects').select()
        .order('created_at', { ascending: false }).order('id')
      if (error) throw error
      return data
    },

    async getBoard(projectId) {
      const { data, error } = await supabase().rpc('get_project_board', { p_project_id: projectId })
      if (error) throw error
      return data
    },

    async analyze(image) {
      const { auth, functions } = supabase()
      const { data: { session }, error: sessionError } = await auth.getSession()
      if (sessionError || !session) throw { code: 'unauthenticated' }

      const body = new FormData()
      body.append('image', image)
      const { data, error } = await functions.invoke<Board>('analyze-interface', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        body,
      })
      if (error instanceof FunctionsHttpError) {
        const response: Response = error.context
        const payload: unknown = await response.json().catch(() => undefined)
        const code = errorCode(payload)
        if (code === 'analysis_failed' && payload && typeof payload === 'object' &&
          'message' in payload && typeof payload.message === 'string' && payload.message.trim()) {
          throw new Error(payload.message)
        }
        if (code && Object.hasOwn(errorMessages, code)) throw { code }
        throw new Error(httpMessage(response.status))
      }
      if (error || !data) throw new Error('No se pudo contactar con el servicio de análisis. Comprueba tu conexión.')
      return data
    },

    async createExampleProject() {
      const { data, error } = await supabase().rpc('create_example_project')
      if (error) throw error
      return data
    },

    async setStatus(taskId, status) {
      const { data, error } = await supabase().rpc('set_task_status', { p_task_id: taskId, p_status: status })
      if (error) throw error
      return data
    },
  }
}

export const api = isDemo ? demoApi : createRemoteApi()
```

### 7. persistenceServices.test.ts

**Ruta relativa** — `tests/persistenceServices.test.ts`

**Ruta absoluta** — `C:\Users\LENOVO\Downloads\SupabaseProject\tests\persistenceServices.test.ts`

Pruebas del SDK real con transporte HTTP controlado.

```typescript
import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient, AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import type { Database } from '../src/supabase.ts'
import { createDraftService } from '../src/services/draftService.ts'
import { createDesignService, sha256File } from '../src/services/designService.ts'
import type { PersistenceErrorKind } from '../src/services/persistenceClient.ts'
import { PersistenceError, toPersistenceError } from '../src/services/persistenceClient.ts'
import type {
  CreateDraftArgs, DraftResponse, ProjectDesignRow, UpdateDraftArgs,
} from '../src/services/persistenceTypes.ts'

const origin = 'http://supabase.test'
const owner = '11111111-1111-4111-8111-111111111111'
const project = '22222222-2222-4222-8222-222222222222'
const designId = '33333333-3333-4333-8333-333333333333'
const requestId = 'aaaaaaaa-4444-4444-8444-444444444444'
const memberId = '55555555-5555-4555-8555-555555555555'
const date = '2026-12-21T00:00:00Z'
const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const file = new File(['abc'], 'screen.png', { type: 'image/png' })
const target = { project_id: project, design_id: designId }
const createArgs: CreateDraftArgs = {
  p_request_id: requestId, p_title: 'InWU', p_description: null, p_objective: 'Diseñar',
  p_wizard_step: 2, p_technologies: ['React'],
  p_members: [{ id: memberId, worker_id: null, name: 'Ana', skills: ['frontend'], availability_hours: 24 }],
}
const updateArgs: UpdateDraftArgs = {
  p_project_id: project, p_expected_revision: 1, p_title: 'Actualizado',
  p_description: null, p_objective: null, p_wizard_step: 3, p_technologies: [], p_members: [],
}

function design(state: ProjectDesignRow['upload_state'] = 'pending'): ProjectDesignRow {
  return {
    id: designId, project_id: project, owner_id: owner, upload_request_id: requestId,
    position: 0, original_name: file.name, content_type: 'image/png',
    byte_size: file.size, sha256, object_path: owner + '/' + project + '/' + designId + '.png',
    upload_state: state, created_at: date, updated_at: date,
    confirmed_at: state === 'ready' ? date : null, deleted_at: state === 'deleted' ? date : null,
    reservation_expires_at: date, lease_token: null, lease_until: null, lease_kind: null, purge_after: null,
  }
}

function draft(revision = 1): DraftResponse {
  return {
    project: {
      id: project, owner_id: owner, title: revision > 1 ? 'Actualizado' : 'InWU', created_at: date,
      is_example: false, description: null, objective: null, planning_state: 'draft', wizard_step: 2,
      revision, updated_at: date, draft_request_id: requestId, discard_revision: null,
    },
    technologies: revision === 1 ? ['React'] : [], members: [], designs: [],
  }
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

function tokenFixture(): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const claims = Buffer.from(JSON.stringify({ sub: owner, role: 'authenticated', exp: Date.now() / 1000 + 3600 })).toString('base64url')
  return [header, claims, 'dGVzdA'].join('.')
}

type Handler = (request: Request) => Response | Promise<Response>

async function setup(authenticated = true) {
  const handlers: Handler[] = []
  const requests: Request[] = []
  const token = tokenFixture()
  const client = createClient<Database>(origin, 'test-public-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const request = new Request(input, init)
        if (new URL(request.url).pathname === '/auth/v1/user') {
          return json({ id: owner, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} })
        }
        requests.push(request)
        const handler = handlers.shift()
        assert.ok(handler, 'Unexpected request: ' + request.url)
        assert.equal(request.headers.get('apikey'), 'test-public-key')
        assert.equal(request.headers.get('authorization'), 'Bearer ' + token)
        return handler(request)
      },
    },
  })
  if (authenticated) {
    const result = await client.auth.setSession({ access_token: token, refresh_token: 'test-refresh-token' })
    assert.ifError(result.error)
    assert.ok(result.data.session)
  }
  return {
    draft: createDraftService(() => client),
    designs: createDesignService(() => client),
    requests,
    respond: (...next: Handler[]) => { handlers.push(...next) },
    done: () => assert.equal(handlers.length, 0, 'All expected requests were consumed'),
  }
}

function rpc(name: string, args: unknown, result: unknown, status = 200): Handler {
  return async request => {
    assert.equal(new URL(request.url).pathname, '/rest/v1/rpc/' + name)
    assert.equal(request.method, 'POST')
    assert.deepEqual(await request.json(), args)
    return json(result, status)
  }
}

function edge(args: unknown, result: unknown, status = 200): Handler {
  return async request => {
    assert.equal(new URL(request.url).pathname, '/functions/v1/project-designs')
    assert.equal(request.method, 'POST')
    assert.deepEqual(await request.json(), args)
    return json(result, status)
  }
}

function errorIs(kind: PersistenceErrorKind, code?: string) {
  return (error: unknown) => {
    assert.ok(error instanceof PersistenceError)
    assert.equal(error.kind, kind)
    if (code) assert.equal(error.code, code)
    return true
  }
}

test('draft RPCs preserve the exact arguments, idempotency key and revision', async () => {
  const api = await setup()
  const deleted = { project_id: project, revision: 2, deleted: true }
  api.respond(
    rpc('create_project_draft', createArgs, draft()),
    rpc('create_project_draft', createArgs, draft(2)),
    rpc('get_project_draft', { p_project_id: project }, draft()),
    rpc('update_project_draft', updateArgs, draft(2)),
    rpc('delete_project_draft', { p_project_id: project, p_expected_revision: 2 }, deleted),
  )
  assert.deepEqual(await api.draft.create(createArgs), draft())
  assert.deepEqual(await api.draft.create(createArgs), draft(2))
  assert.deepEqual(await api.draft.get({ p_project_id: project }), draft())
  assert.deepEqual(await api.draft.update(updateArgs), draft(2))
  assert.deepEqual(await api.draft.delete({ p_project_id: project, p_expected_revision: 2 }), deleted)
  api.done()
})

test('draft create forwards optional SQL defaults without synthesizing fields', async () => {
  const api = await setup()
  const args = { p_request_id: requestId, p_title: 'InWU' }
  api.respond(rpc('create_project_draft', args, draft()))
  await api.draft.create(args)
  api.done()
})

test('RPC errors retain SQLSTATE and structured conflicts even with generic HTTP status', async () => {
  const api = await setup()
  const conflict = { code: 'IW409', message: 'Conflict', details: JSON.stringify({ reason: 'revision_conflict', current_revision: 7 }) }
  const blocked = { code: 'IW409', message: 'Designs', details: '{"reason":"designs_associated","current_revision":2}' }
  api.respond(
    rpc('update_project_draft', updateArgs, conflict, 500),
    rpc('delete_project_draft', { p_project_id: project, p_expected_revision: 2 }, blocked, 500),
    rpc('create_project_draft', createArgs, { code: 'IW422', message: 'Invalid data' }, 500),
    rpc('get_project_draft', { p_project_id: project }, { code: 'IW404', message: 'Not found' }, 500),
    rpc('get_project_draft', { p_project_id: project }, { code: 'IW401', message: 'No session' }, 500),
  )
  await assert.rejects(api.draft.update(updateArgs), error => {
    errorIs('conflict', 'IW409')(error)
    const conflict = error as PersistenceError
    assert.equal(conflict.reason, 'revision_conflict')
    assert.equal(conflict.currentRevision, 7)
    assert.equal(conflict.status, 500)
    return true
  })
  await assert.rejects(api.draft.delete({ p_project_id: project, p_expected_revision: 2 }), error => {
    errorIs('conflict', 'IW409')(error)
    assert.equal((error as PersistenceError).reason, 'designs_associated')
    return true
  })
  await assert.rejects(api.draft.create(createArgs), errorIs('validation', 'IW422'))
  await assert.rejects(api.draft.get({ p_project_id: project }), errorIs('not_found', 'IW404'))
  await assert.rejects(api.draft.get({ p_project_id: project }), errorIs('authentication', 'IW401'))
  assert.equal(api.requests.length, 5, 'No automatic retry or deletion fallback')
  api.done()
})

test('missing session prevents RPC, Edge and Storage requests', async () => {
  const api = await setup(false)
  await assert.rejects(api.draft.get({ p_project_id: project }), errorIs('authentication', 'IW401'))
  await assert.rejects(api.designs.reconcile(target), errorIs('authentication', 'IW401'))
  await assert.rejects(api.designs.download(design('ready')), errorIs('authentication', 'IW401'))
  assert.equal(api.requests.length, 0)
})

test('auth refresh and configuration errors stay distinguishable', async () => {
  assert.equal(toPersistenceError(new AuthApiError('Invalid refresh token', 400, 'refresh_token_not_found'), undefined, 'authentication').kind, 'authentication')
  assert.equal(toPersistenceError(new AuthRetryableFetchError('Offline', 0), undefined, 'authentication').kind, 'network')
  const service = createDraftService(() => { throw new Error('Missing configuration') })
  await assert.rejects(service.get({ p_project_id: project }), errorIs('configuration'))
})

test('unsafe expected revisions are rejected before making any request', async () => {
  const api = await setup()
  for (const revision of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN]) {
    await assert.rejects(api.draft.update({ ...updateArgs, p_expected_revision: revision }), errorIs('validation', 'IW422'))
    await assert.rejects(api.draft.delete({ p_project_id: project, p_expected_revision: revision }), errorIs('validation', 'IW422'))
    await assert.rejects(api.designs.deleteDraft({ project_id: project, expected_revision: revision }), errorIs('validation', 'IW422'))
  }
  assert.equal(api.requests.length, 0)
})

test('SHA-256 uses the bytes and reservations retain the caller request ID', async () => {
  assert.equal(await sha256File(new Blob(['abc'])), sha256)
  const api = await setup()
  const uppercaseRequestId = requestId.toUpperCase()
  const request = {
    action: 'reserve', project_id: project, request_id: uppercaseRequestId,
    original_name: 'screen.png', content_type: 'image/png', byte_size: 3, sha256,
  }
  api.respond(edge(request, design()), edge(request, design('ready')), edge(request, design('deleted')))
  const input = { project_id: project, request_id: uppercaseRequestId, file }
  assert.deepEqual(await api.designs.reserve(input), design())
  assert.deepEqual(await api.designs.reserve(input), design('ready'))
  assert.deepEqual(await api.designs.reserve(input), design('deleted'))
  api.done()
})

test('upload sends the original filename, type and bytes via multipart', async () => {
  const api = await setup()
  api.respond(async request => {
    assert.equal(new URL(request.url).pathname, '/functions/v1/project-designs')
    assert.match(request.headers.get('content-type') ?? '', /^multipart\/form-data; boundary=/)
    const form = await request.formData()
    assert.deepEqual([...form.keys()], ['action', 'project_id', 'design_id', 'image'])
    assert.equal(form.get('action'), 'upload')
    assert.equal(form.get('project_id'), project)
    assert.equal(form.get('design_id'), designId)
    const uploaded = form.get('image')
    assert.ok(uploaded instanceof File)
    assert.equal(uploaded.name, file.name)
    assert.equal(uploaded.type, file.type)
    assert.equal(await uploaded.text(), 'abc')
    return json(design('ready'))
  })
  assert.deepEqual(await api.designs.upload({ ...target, image: file }), design('ready'))
  api.done()
})

test('reserve and upload reject empty, unsupported or oversized files before transport', async () => {
  const api = await setup()
  for (const invalid of [
    new File([], 'empty.png', { type: 'image/png' }),
    new File(['abc'], 'file.txt', { type: 'text/plain' }),
    new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }),
  ]) {
    await assert.rejects(api.designs.reserve({ project_id: project, request_id: requestId, file: invalid }), errorIs('validation'))
    await assert.rejects(api.designs.upload({ ...target, image: invalid }), errorIs('validation'))
  }
  assert.equal(api.requests.length, 0)
})

test('reconcile exposes pending, ready and deleted; delete returns the tombstone', async () => {
  const api = await setup()
  api.respond(
    edge({ ...target, action: 'reconcile' }, design()),
    edge({ ...target, action: 'reconcile' }, design('ready')),
    edge({ ...target, action: 'reconcile' }, design('deleted')),
    edge({ ...target, action: 'delete' }, design('deleted')),
  )
  for (const state of ['pending', 'ready', 'deleted'] as const) {
    assert.equal((await api.designs.reconcile(target)).upload_state, state)
  }
  assert.deepEqual(await api.designs.delete(target), design('deleted'))
  api.done()
})

test('HTTP 202 discard remains pending and the consumer may resume with the same revision', async () => {
  const api = await setup()
  const input = { project_id: project, expected_revision: 2 }
  const pending = { project_id: project, deleted: false, pending: true }
  const deleted = { project_id: project, deleted: true, revision: 6 }
  api.respond(edge({ ...input, action: 'delete_draft' }, pending, 202), edge({ ...input, action: 'delete_draft' }, deleted))
  assert.deepEqual(await api.designs.deleteDraft(input), pending)
  assert.equal(api.requests.length, 1, '202 must not trigger another deletion automatically')
  assert.deepEqual(await api.designs.deleteDraft(input), deleted)
  api.done()
})

test('Edge HTTP errors preserve conflict details, validation, authorization and server failures', async () => {
  const api = await setup()
  const request = { ...target, action: 'delete' }
  const details = { reason: 'revision_conflict', current_revision: 9 }
  api.respond(
    edge(request, { code: 'IW409', message: 'Conflict', details: JSON.stringify(details) }, 409),
    edge(request, { code: 'DESIGN_ERROR', message: 'Busy' }, 409),
    edge(request, { code: 'DESIGN_ERROR', message: 'Invalid image' }, 400),
    edge(request, { code: 'DESIGN_ERROR', message: 'Too large' }, 413),
    edge(request, { code: 'DESIGN_ERROR', message: 'Auth required' }, 401),
    edge(request, { code: 'IW404', message: 'Design not found' }, 404),
    () => new Response('Gateway unavailable', { status: 503 }),
  )
  await assert.rejects(api.designs.delete(target), error => {
    errorIs('conflict', 'IW409')(error)
    assert.deepEqual((error as PersistenceError).details, details)
    assert.equal((error as PersistenceError).currentRevision, 9)
    return true
  })
  await assert.rejects(api.designs.delete(target), errorIs('conflict', 'DESIGN_ERROR'))
  await assert.rejects(api.designs.delete(target), errorIs('validation'))
  await assert.rejects(api.designs.delete(target), errorIs('validation'))
  await assert.rejects(api.designs.delete(target), errorIs('authentication'))
  await assert.rejects(api.designs.delete(target), errorIs('not_found'))
  await assert.rejects(api.designs.delete(target), errorIs('server'))
  api.done()
})

test('network failures from RPC, Edge and Storage are classified without replaying mutations', async () => {
  const api = await setup()
  const offline = () => { throw new TypeError('Network unavailable') }
  api.respond(offline, offline, offline)
  await assert.rejects(api.draft.create(createArgs), errorIs('network'))
  await assert.rejects(api.designs.delete(target), errorIs('network'))
  await assert.rejects(api.designs.download(design('ready')), errorIs('network'))
  assert.equal(api.requests.length, 3)
  api.done()
})

test('download uses authenticated Storage and requires ready metadata', async () => {
  const api = await setup()
  await assert.rejects(api.designs.download(design()), errorIs('conflict', 'DESIGN_NOT_READY'))
  assert.equal(api.requests.length, 0)
  api.respond(
    request => {
      assert.equal(request.method, 'GET')
      assert.equal(new URL(request.url).pathname, '/storage/v1/object/inwu-project-designs/' + design().object_path)
      return new Response(file, { headers: { 'Content-Type': file.type } })
    },
    () => json({ statusCode: '404', message: 'Object not found' }, 400),
  )
  const image = await api.designs.download(design('ready'))
  assert.ok(image instanceof Blob)
  assert.equal(await sha256File(image), sha256)
  await assert.rejects(api.designs.download(design('ready')), errorIs('not_found'))
  api.done()
})

test('inconsistent success responses fail as protocol errors', async () => {
  const api = await setup()
  const input = { project_id: project, expected_revision: 2 }
  api.respond(
    rpc('get_project_draft', { p_project_id: project }, draft(Number.MAX_SAFE_INTEGER + 1)),
    edge({ ...input, action: 'delete_draft' }, { project_id: project, deleted: true, revision: 3 }, 202),
    edge({ ...input, action: 'delete_draft' }, { project_id: project, deleted: false, pending: true }, 200),
    edge({ ...target, action: 'delete' }, design('ready')),
  )
  await assert.rejects(api.draft.get({ p_project_id: project }), errorIs('protocol'))
  await assert.rejects(api.designs.deleteDraft(input), errorIs('protocol'))
  await assert.rejects(api.designs.deleteDraft(input), errorIs('protocol'))
  await assert.rejects(api.designs.delete(target), errorIs('protocol'))
  api.done()
})
```

### 8. package.json

**Ruta relativa** — `package.json`

**Ruta absoluta** — `C:\Users\LENOVO\Downloads\SupabaseProject\package.json`

Comando de pruebas de frontend ampliado para incluir las pruebas de servicios.

```json
{
  "name": "inwu-frontend",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "test:frontend": "node --experimental-transform-types --test tests/projectDraft.test.ts tests/persistenceServices.test.ts",
    "build": "tsc --noEmit && vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "@fontsource-variable/space-grotesk": "^5.3.1",
    "@fontsource/ibm-plex-mono": "^5.3.2",
    "@fontsource/ibm-plex-sans": "^5.3.1",
    "@supabase/supabase-js": "^2.89.0",
    "lucide-react": "^0.548.0",
    "react": "^19.2.0",
    "react-dom": "^19.2.0"
  },
  "devDependencies": {
    "@types/node": "^24.10.0",
    "@types/react": "^19.2.0",
    "@types/react-dom": "^19.2.0",
    "@vitejs/plugin-react": "^5.1.0",
    "typescript": "~5.9.3",
    "vite": "^7.3.0"
  }
}
```
