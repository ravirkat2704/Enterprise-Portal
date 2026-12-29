import { io, type Socket } from 'socket.io-client'
import { API_ORIGIN } from '../services/apiClient'

export type RealtimeHandlers = {
  onNotification?: (payload: unknown) => void
  onWorkspaceEvent?: (event: string, payload: unknown) => void
}

export type ProjectRoomHandlers = {
  onSubscribed?: () => void
  onDisconnected?: () => void
  onError?: (message: string) => void
}

let sharedSocket: Socket | null = null
let activeConsumers = 0
const projectRooms = new Map<string, Set<ProjectRoomHandlers>>()

function joinProjectRoom(socket: Socket, projectId: string): void {
  const handlers = projectRooms.get(projectId)
  if (!handlers?.size || !socket.connected) return

  socket.emit('subscribe:project', projectId, (result: { ok: boolean; error?: string }) => {
    const activeHandlers = projectRooms.get(projectId)
    if (!activeHandlers?.size) {
      socket.emit('unsubscribe:project', projectId)
      return
    }
    if (!result.ok) {
      for (const handler of activeHandlers) {
        handler.onError?.(result.error || 'Could not join this project chat.')
      }
      return
    }
    for (const handler of activeHandlers) handler.onSubscribed?.()
  })
}

function resolveSocketTransports(): Array<'polling' | 'websocket'> {
  const configured = String(import.meta.env.VITE_SOCKET_TRANSPORTS || '')
    .split(',')
    .map((value) => value.trim())
    .filter((value): value is 'polling' | 'websocket' =>
      value === 'polling' || value === 'websocket',
    )
  if (configured.length) return configured
  // Same-origin production proxies (such as Render Static Site rewrites) may not
  // forward TLS WebSocket upgrades. Default to HTTP long-polling so auth stays
  // on HttpOnly/Secure/SameSite=Lax cookies without repeated 400 handshake errors.
  // Set VITE_SOCKET_TRANSPORTS=websocket,polling when behind a WS-capable proxy.
  return import.meta.env.PROD && !API_ORIGIN ? ['polling'] : ['websocket', 'polling']
}

function getSocket(): Socket {
  if (!sharedSocket) {
    const target = API_ORIGIN || undefined
    const transports = resolveSocketTransports()
    sharedSocket = io(target, {
      withCredentials: true,
      transports,
      upgrade: transports.includes('websocket'),
      reconnectionDelay: 2000,
    })
    sharedSocket.on('connect', () => {
      for (const projectId of projectRooms.keys()) {
        joinProjectRoom(sharedSocket!, projectId)
      }
    })
    sharedSocket.on('disconnect', () => {
      for (const handlers of projectRooms.values()) {
        for (const handler of handlers) handler.onDisconnected?.()
      }
    })
    sharedSocket.on('connect_error', () => {
      for (const handlers of projectRooms.values()) {
        for (const handler of handlers) handler.onDisconnected?.()
      }
    })
  }
  return sharedSocket
}

/**
 * Subscribe to real-time notification and workspace events from the backend Socket.IO server.
 * Automatically manages connection reference counting so unused sockets close cleanly.
 */
export function subscribeToRealtime(handlers: RealtimeHandlers): () => void {
  const socket = getSocket()
  activeConsumers += 1

  const handleNotification = (payload: unknown) => {
    handlers.onNotification?.(payload)
  }

  const workspaceEvents = [
    'task:created',
    'task:updated',
    'task:commented',
    'discussion:message',
    'activity:new',
    'project:updated',
    'course_request:updated',
    'org:updated',
    'org:deleted',
    'member:updated',
  ] as const

  const boundWorkspaceHandlers = workspaceEvents.map((eventName) => {
    const fn = (payload: unknown) => {
      handlers.onWorkspaceEvent?.(eventName, payload)
    }
    socket.on(eventName, fn)
    return { eventName, fn }
  })

  socket.on('notification:new', handleNotification)

  return () => {
    socket.off('notification:new', handleNotification)
    for (const { eventName, fn } of boundWorkspaceHandlers) {
      socket.off(eventName, fn)
    }
    activeConsumers = Math.max(0, activeConsumers - 1)
    if (activeConsumers === 0 && sharedSocket) {
      sharedSocket.disconnect()
      sharedSocket = null
    }
  }
}

/**
 * Join a project-scoped Socket.IO room and restore it after reconnects.
 */
export function subscribeToProjectRoom(
  projectId: string,
  handlers: ProjectRoomHandlers = {},
): () => void {
  if (!projectId) return () => {}
  const socket = getSocket()
  activeConsumers += 1
  const subscribers = projectRooms.get(projectId) ?? new Set<ProjectRoomHandlers>()
  subscribers.add(handlers)
  projectRooms.set(projectId, subscribers)
  joinProjectRoom(socket, projectId)

  return () => {
    const activeHandlers = projectRooms.get(projectId)
    activeHandlers?.delete(handlers)
    if (!activeHandlers?.size) {
      projectRooms.delete(projectId)
      if (sharedSocket?.connected) sharedSocket.emit('unsubscribe:project', projectId)
    }
    activeConsumers = Math.max(0, activeConsumers - 1)
    if (activeConsumers === 0 && sharedSocket) {
      sharedSocket.disconnect()
      sharedSocket = null
    }
  }
}
