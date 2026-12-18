import { createServer } from 'vite'

export async function frontend() {
  const vite = await createServer({ root: import.meta.dirname })
  await vite.listen()
  return vite
}
