import { OpenAPIHono, z } from '@hono/zod-openapi'

const ClientError = z.object({
  source: z.enum(['react_boundary', 'window_error', 'unhandled_rejection']),
  name: z.string().trim().min(1).max(80),
  message: z.string().trim().min(1).max(240),
  path: z.string().trim().max(120),
  release: z.string().trim().max(40),
})

const windows = new Map<string, { startedAt: number; count: number }>()
const MAX_REQUEST_BYTES = 2_048
const MAX_EVENTS_PER_MINUTE = 12

function scrub(value: string): string {
  return value
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(?:sk-kb-|kf_live_)[A-Za-z0-9_-]+/gi, '[redacted-key]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/\b\+?\d[\d\s().-]{8,}\d\b/g, '[redacted-number]')
    .replace(/https?:\/\/\S+/gi, '[redacted-url]')
    .slice(0, 240)
}

function safePath(value: string): string {
  return value
    .split('/')
    .map((segment) => {
      if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(segment) || segment.length > 32) return ':id'
      return segment.replace(/[^\w.-]/g, '')
    })
    .join('/')
    .slice(0, 120)
}

function allowedRequest(key: string, now: number): boolean {
  const current = windows.get(key)
  if (!current || now - current.startedAt >= 60_000) {
    if (windows.size >= 2_000) {
      for (const [entry, value] of windows) {
        if (now - value.startedAt >= 60_000) windows.delete(entry)
      }
    }
    if (!current && windows.size >= 2_000) return false
    windows.set(key, { startedAt: now, count: 1 })
    return true
  }

  if (current.count >= MAX_EVENTS_PER_MINUTE) return false
  current.count += 1
  return true
}

export const telemetryApp = new OpenAPIHono()

telemetryApp.post('/v1/telemetry/client-errors', async (c) => {
  const contentLength = Number(c.req.header('content-length') || 0)
  if (contentLength > MAX_REQUEST_BYTES) return c.json({ error: 'payload_too_large' }, 413)

  const forwardedFor = c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
  const sourceKey = forwardedFor || 'unknown'
  if (!allowedRequest(sourceKey, Date.now())) return c.json({ error: 'rate_limited' }, 429)

  const body = await c.req.text()
  if (body.length > MAX_REQUEST_BYTES) return c.json({ error: 'payload_too_large' }, 413)

  let raw: unknown = null
  try {
    raw = JSON.parse(body)
  } catch {
    return c.json({ error: 'invalid_event' }, 400)
  }
  const parsed = ClientError.safeParse(raw)
  if (!parsed.success) return c.json({ error: 'invalid_event' }, 400)

  console.error(JSON.stringify({
    event: 'browser_error',
    request_id: c.get('requestId') as string | undefined,
    source: parsed.data.source,
    name: scrub(parsed.data.name),
    message: scrub(parsed.data.message),
    path: safePath(parsed.data.path),
    release: parsed.data.release.replace(/[^\w.+-]/g, '').slice(0, 40),
  }))

  return c.json({ received: true }, 202)
})
