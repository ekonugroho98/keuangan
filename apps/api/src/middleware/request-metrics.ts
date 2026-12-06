import type { MiddlewareHandler } from 'hono'

function normalizePath(path: string): string {
  return path
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:id')
    .replace(/\/\d{1,20}(?=\/|$)/g, '/:id')
    .replace(/\/[A-Za-z0-9_-]{32,}(?=\/|$)/g, '/:id')
}

export const requestMetrics = (): MiddlewareHandler => async (c, next) => {
  const startedAt = performance.now()
  let thrown = false

  try {
    await next()
  } catch (error) {
    thrown = true
    throw error
  } finally {
    const status = thrown ? Math.max(c.res.status, 500) : c.res.status
    const record = {
      event: 'http_request',
      request_id: c.get('requestId') as string | undefined,
      method: c.req.method,
      path: normalizePath(c.req.path),
      status,
      duration_ms: Math.round((performance.now() - startedAt) * 10) / 10,
    }
    const line = JSON.stringify(record)

    if (status >= 500) console.error(line)
    else if (status >= 400) console.warn(line)
    else console.info(line)
  }
}
