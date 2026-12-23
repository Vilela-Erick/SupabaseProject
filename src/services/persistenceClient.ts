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
