import { io, type Socket } from 'socket.io-client'
import { API_ORIGIN } from '../services/apiClient'

export type RealtimeHandlers = {
  onNotification?: (payload: unknown) => void
  onWorkspaceEvent?: (event: string, payload: unknown) => void
}

let sharedSocket: Socket | null = null
let activeConsumers = 0

function getSocket(): Socket {
  if (!sharedSocket) {
    const target = API_ORIGIN || undefined
    sharedSocket = io(target, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
      reconnectionDelay: 2000,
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
 * Join a project-scoped Socket.IO room so task/comment updates in that project stream live.
 */
export function subscribeToProjectRoom(projectId: string): void {
  if (!projectId) return
  const socket = getSocket()
  socket.emit('subscribe:project', projectId)
}
