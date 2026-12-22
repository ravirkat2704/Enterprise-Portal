import { execFile, spawn } from 'node:child_process'
import { readdir, readFile, unlink } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const backendRoot = path.join(root, 'backend')
const frontendRoot = path.join(root, 'frontend')
const backendPort = Number(process.env.PORT || 5000)
const backendOrigin = `http://127.0.0.1:${backendPort}`
// Match Vite's explicit --host value so the readiness probe checks the same
// address that Vite publishes in its command lock.
const frontendOrigin = 'http://127.0.0.1:5173'
const execFileAsync = promisify(execFile)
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
  const deadline = Date.now() + 15_000
  while (!stopping && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Backend stopped before becoming ready.')
    try {
      const response = await fetch(`${backendOrigin}/api/health`, { signal: AbortSignal.timeout(1500) })
      if (response.status === 200) return true
      if (response.status === 503) {
        console.warn('Backend is listening, but MongoDB is disconnected. Starting the frontend; database-backed features will work after the Atlas connection is restored.')
        return false
      }
    } catch {
      // The backend may still be starting or reconnecting to MongoDB.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  if (!stopping) {
    console.warn('Backend health could not be confirmed after 15 seconds. Starting the frontend anyway; check backend/.env, MongoDB Atlas Network Access, and port 5000.')
  }
  return false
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

async function portIsInUse(port, host) {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', (error) => resolve(error?.code === 'EADDRINUSE'))
    probe.listen(port, host, () => probe.close(() => resolve(false)))
  })
}

async function frontendIsReady() {
  try {
    const response = await fetch(`${frontendOrigin}/@vite/client`, { signal: AbortSignal.timeout(1500) })
    return response.ok
  } catch {
    return false
  }
}

async function frontendHasLiveViteLock() {
  const lockDir = path.join(frontendRoot, 'node_modules', '.vite', 'lock')
  let files
  try {
    files = await readdir(lockDir)
  } catch {
    return false
  }

  const expectedRoot = path.resolve(frontendRoot).toLowerCase()
  for (const file of files) {
    if (!file.endsWith('.json')) continue
    try {
      const record = JSON.parse(await readFile(path.join(lockDir, file), 'utf8'))
      const recordRoot = typeof record.root === 'string' ? path.resolve(record.root).toLowerCase() : ''
      if (
        record.command !== 'dev' ||
        record.mode !== 'development' ||
        !Number.isInteger(record.pid) ||
        record.pid < 1 ||
        recordRoot !== expectedRoot
      ) continue
      if (await isRecordedViteProcessAlive(record)) return true
      await unlink(path.join(lockDir, file)).catch(() => {})
    } catch {
      // Ignore incomplete or invalid lock files while Vite is starting.
    }
  }
  return false
}

async function isRecordedViteProcessAlive(record) {
  if (process.platform === 'win32' && typeof record.startTime === 'string') {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `(Get-Process -Id ${record.pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`,
        ],
        { timeout: 5000, windowsHide: true },
      )
      return record.startTime === `win32:${stdout.trim()}`
    } catch {
      return false
    }
  }

  try {
    process.kill(record.pid, 0)
    return true
  } catch (error) {
    return error?.code !== 'ESRCH'
  }
}

async function waitForFrontend(child) {
  const deadline = Date.now() + 30_000
  while (!stopping && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Frontend stopped before becoming ready.')
    if (await frontendIsReady()) return
    if (await frontendHasLiveViteLock()) return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  if (!stopping) console.warn(`Frontend process is still running, but its page could not be confirmed at ${frontendOrigin}.`)
}

try {
  let backend
  if (await backendIsReady()) {
    console.log(`Reusing healthy backend at ${backendOrigin}/api`)
  } else if (await portIsInUse(backendPort, '::')) {
    console.warn(`Backend port ${backendPort} is already in use; using the service already bound there.`)
  } else {
    backend = startNode('Backend', backendRoot, [
      path.join(backendRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      'watch',
      'src/server.ts',
    ])
    const backendReady = await waitForBackend(backend)
    console.log(backendReady ? `Backend ready at ${backendOrigin}/api` : `Backend process started at ${backendOrigin}; health is not confirmed`)
  }

  if (await frontendIsReady()) {
    console.log(`Reusing frontend at ${frontendOrigin}`)
  } else if (await frontendHasLiveViteLock()) {
    console.log(`Reusing existing Vite process for this project at ${frontendOrigin}`)
  } else if (await portIsInUse(5173, '127.0.0.1')) {
    console.warn(`Port 5173 is already in use; leaving the existing frontend running at ${frontendOrigin}.`)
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
  console.log('Open your project: http://localhost:5173/')
  console.log('Direct local address: http://127.0.0.1:5173/')
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  stop(1)
}
