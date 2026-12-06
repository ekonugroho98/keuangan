const recentEvents = new Map()
let installed = false

const rawBaseUrl = import.meta.env.VITE_API_BASE_URL
const API_BASE_URL = (import.meta.env.PROD && (!rawBaseUrl || rawBaseUrl.includes('localhost:5173'))
  ? 'https://karaya-api-v1.vercel.app'
  : rawBaseUrl || '').replace(/\/$/, '')

function errorDetails(value) {
  if (value instanceof Error) {
    return { name: value.name || 'Error', message: value.message || 'Unknown error' }
  }

  if (typeof value === 'string') return { name: 'UnhandledRejection', message: value }
  return { name: 'UnhandledRejection', message: 'Unhandled promise rejection' }
}

export function reportClientError(value, source = 'window_error') {
  if (!API_BASE_URL || typeof window === 'undefined') return

  const { name, message } = errorDetails(value)
  const key = `${source}:${name}:${message}`
  const now = Date.now()
  if (now - (recentEvents.get(key) || 0) < 30_000) return
  if (recentEvents.size >= 20) recentEvents.clear()
  recentEvents.set(key, now)

  const payload = {
    source,
    name: name.slice(0, 80),
    message: message.slice(0, 240),
    path: window.location.pathname.slice(0, 120),
    release: String(import.meta.env.VITE_APP_VERSION || import.meta.env.MODE || 'unknown').slice(0, 40),
  }

  fetch(`${API_BASE_URL}/v1/telemetry/client-errors`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
    credentials: 'omit',
  }).catch(() => {})
}

export function installClientErrorReporting() {
  if (installed || typeof window === 'undefined') return
  installed = true

  window.addEventListener('error', (event) => {
    reportClientError(event.error || event.message || 'Browser error', 'window_error')
  })

  window.addEventListener('unhandledrejection', (event) => {
    reportClientError(event.reason, 'unhandled_rejection')
  })
}
