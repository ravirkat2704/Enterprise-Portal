import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const backendRoot = path.join(root, 'backend')
const frontendRoot = path.join(root, 'frontend')
const backendPort = Number(process.env.PORT || 5000)
const backendOrigin = `http://127.0.0.1:${backendPort}`
const frontendOrigin = 'http://localhost:5173'
const children = new Set()
let stopping = false

function startNode(label, cwd, args, extraEnv = {}) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: 'inherit',
  })
  children.add(child)
  child.once('exit', (code, signal) => {
    children.delete(child)
    if (!stopping) {
      console.error(`${label} stopped (${signal ?? `exit ${code ?? 1}`}).`)
      stop(code || 1)
    }
  })
  child.once('error', (error) => {
    console.error(`Could not start ${label}: ${error.message}`)
    stop(1)
  })
  return child
}

function stop(exitCode = 0) {
  if (stopping) return
  stopping = true
  process.exitCode = exitCode
  for (const child of children) child.kill('SIGTERM')
}

process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())

async function waitForBackend(child) {
  const deadline = Date.now() + 120_000
  while (!stopping && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Backend stopped before becoming ready.')
    try {
      const response = await fetch(`${backendOrigin}/api/health`, { signal: AbortSignal.timeout(1500) })
      if (response.ok) return
    } catch {
      // The backend may still be starting or reconnecting to MongoDB.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  if (!stopping) throw new Error('Backend did not become healthy within 2 minutes. Check MongoDB and backend/.env.')
}

async function backendIsReady() {
  try {
    const response = await fetch(`${backendOrigin}/api/health`, { signal: AbortSignal.timeout(1500) })
    if (!response.ok) return false
    const health = await response.json().catch(() => null)
    return health?.status === 'ok' && health?.database === 'connected'
  } catch {
    return false
  }
}

async function frontendIsReady() {
  try {
    const response = await fetch(`${frontendOrigin}/@vite/client`, { signal: AbortSignal.timeout(1500) })
    return response.ok
  } catch {
    return false
  }
}

async function waitForFrontend(child) {
  const deadline = Date.now() + 30_000
  while (!stopping && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Frontend stopped before becoming ready.')
    if (await frontendIsReady()) return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  if (!stopping) throw new Error('Frontend did not become ready at http://localhost:5173.')
}

try {
  let backend
  if (await backendIsReady()) {
    console.log(`Reusing healthy backend at ${backendOrigin}/api`)
  } else {
    backend = startNode('Backend', backendRoot, [
      path.join(backendRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      'watch',
      'src/server.ts',
    ])
    await waitForBackend(backend)
    console.log(`Backend ready at ${backendOrigin}/api`)
  }

  if (await frontendIsReady()) {
    console.log(`Reusing frontend at ${frontendOrigin}`)
  } else {
    const frontend = startNode(
      'Frontend',
      frontendRoot,
      [
        path.join(frontendRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
        '--host',
        '127.0.0.1',
        '--strictPort',
      ],
      { VITE_BACKEND_ORIGIN: backendOrigin },
    )
    await waitForFrontend(frontend)
    console.log('Frontend starting at http://127.0.0.1:5173')
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  stop(1)
}
