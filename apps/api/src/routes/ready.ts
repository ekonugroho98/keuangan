import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import { checkDbHealth } from '../db/client'

const ReadinessResponse = z.object({
  status: z.enum(['ready', 'not_ready']),
  db: z.enum(['ok', 'not_configured', 'error']),
  db_latency_ms: z.number().nullable(),
})

const readyRoute = createRoute({
  method: 'get',
  path: '/v1/ready',
  summary: 'Kesiapan layanan',
  description: 'Memeriksa kesiapan API dan koneksi database. Gunakan endpoint ini untuk synthetic monitoring.',
  tags: ['system'],
  responses: {
    200: { content: { 'application/json': { schema: ReadinessResponse } }, description: 'API dan database siap' },
    503: { content: { 'application/json': { schema: ReadinessResponse } }, description: 'API belum siap menerima trafik' },
  },
})

export const readyApp = new OpenAPIHono()

readyApp.openapi(readyRoute, async (c) => {
  const startedAt = performance.now()
  const db = await checkDbHealth()
  const ready = db === 'ok'

  return c.json(
    {
      status: ready ? 'ready' as const : 'not_ready' as const,
      db,
      db_latency_ms: db === 'not_configured' ? null : Math.round((performance.now() - startedAt) * 10) / 10,
    },
    ready ? 200 : 503,
  )
})
