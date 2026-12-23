import { FunctionsHttpError } from '@supabase/supabase-js'
import type { Board } from '../contract.ts'
import { getSupabaseClient, invalidResponse, requireRevision, sameUuid, toPersistenceError, withSession } from './persistenceClient.ts'
import type { ClientProvider } from './persistenceClient.ts'

export function createPlanningService(provider: ClientProvider = getSupabaseClient) {
  return {
    async generate(projectId: string, revision: number): Promise<Board> {
      requireRevision(revision)
      return withSession(provider, async (client, token) => {
        const { data, error, response } = await client.functions.invoke<Board>('plan-project', {
          headers: { Authorization: 'Bearer ' + token },
          body: { project_id: projectId, expected_revision: revision },
        })
        if (error instanceof FunctionsHttpError) {
          const http: Response = error.context
          throw toPersistenceError(await http.json().catch(() => undefined), http.status)
        }
        if (error) throw toPersistenceError(error, response?.status)
        if (!sameUuid(data?.project?.id, projectId) || data?.project.planning_state !== 'planned' || !data.tasks?.length) throw invalidResponse()
        return data
      })
    },
  }
}
export const planningService = createPlanningService()
