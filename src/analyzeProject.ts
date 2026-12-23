import { api } from './api'
import { saveProjectPreview } from './projectPreviews'

export async function analyzeProjectImage(file: File) {
  const board = await api.analyze(file)
  await saveProjectPreview(board.project.id, file)
  return board
}
