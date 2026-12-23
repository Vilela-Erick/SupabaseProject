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
  if (!['draft', 'planning'].includes(draft.project?.planning_state) || !isRevision(draft.project.revision) ||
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

    findByRequest(requestId: string): Promise<DraftResponse | null> {
      return withSession(clientProvider, async client => {
        const result = await client.from('projects').select('id')
          .eq('draft_request_id', requestId).eq('planning_state', 'draft').maybeSingle()
        if (result.error) throw toPersistenceError(result.error, result.status)
        if (!result.data) return null
        return checkedDraft(unwrap(await client.rpc('get_project_draft', { p_project_id: result.data.id })))
      })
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
