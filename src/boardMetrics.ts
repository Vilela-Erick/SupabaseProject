import type { BoardTask } from './contract'

export function getBoardMetrics(tasks: readonly BoardTask[]) {
  const completed = tasks.filter(task => task.status === 'done').length
  const total = tasks.length
  const memberCount = new Set(tasks.flatMap(task => task.assignee_id ? [task.assignee_id] : [])).size
  return {
    total,
    completed,
    memberCount,
    inProgress: tasks.filter(task => task.status === 'in_progress').length,
    blocked: tasks.filter(task => task.is_blocked).length,
    progress: total ? Math.round(completed / total * 100) : 0,
  }
}
