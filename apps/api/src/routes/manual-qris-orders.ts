import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import { CreateManualQrisOrderBodySchema } from '@karaya/shared/schemas'
import { PAID_PLAN_CATALOG, formatIdr } from '@karaya/shared/pricing'
import { requireUserId } from '../auth/middleware'
import * as orders from '../services/manual-qris-orders'

const OkAny = {
  200: { content: { 'application/json': { schema: z.any() } }, description: 'OK' },
}

const InvoiceParamsSchema = z.object({ invoice_id: z.string().min(20).max(100) })

export const manualQrisOrdersPublicApp = new OpenAPIHono()
export const manualQrisOrdersApp = new OpenAPIHono()

manualQrisOrdersPublicApp.openapi(
  createRoute({ method: 'get', path: '/v1/orders/catalog', tags: ['orders'], summary: 'Katalog paket QRIS saat ini', responses: OkAny }),
  (c) => c.json(Object.values(PAID_PLAN_CATALOG).map((plan) => ({
    code: plan.code,
    name: plan.name,
    amount_idr: plan.amountIdr,
    amount_display: formatIdr(plan.amountIdr),
    duration_days: plan.durationDays,
    qris_asset: plan.qrisAsset,
    includes_whatsapp_group: plan.includesWhatsAppGroup,
  }))),
)

manualQrisOrdersPublicApp.openapi(
  createRoute({
    method: 'post', path: '/v1/orders', tags: ['orders'], summary: 'Buat invoice QRIS manual',
    request: { body: { content: { 'application/json': { schema: CreateManualQrisOrderBodySchema } } } },
    responses: { 201: { content: { 'application/json': { schema: z.unknown() } }, description: 'Invoice dibuat dari katalog server' } },
  }),
  async (c) => c.json(await orders.createManualQrisOrder(c.req.valid('json')), 201),
)

manualQrisOrdersPublicApp.openapi(
  createRoute({
    method: 'get', path: '/v1/orders/{invoice_id}', tags: ['orders'], summary: 'Lihat status invoice QRIS',
    request: { params: InvoiceParamsSchema }, responses: OkAny,
  }),
  async (c) => c.json(await orders.getManualQrisOrder(c.req.valid('param').invoice_id)),
)

manualQrisOrdersPublicApp.openapi(
  createRoute({
    method: 'post', path: '/v1/orders/{invoice_id}/paid', tags: ['orders'], summary: 'Tandai pembayaran untuk diverifikasi admin',
    request: { params: InvoiceParamsSchema }, responses: OkAny,
  }),
  async (c) => c.json(await orders.markManualQrisOrderPaid(c.req.valid('param').invoice_id)),
)

manualQrisOrdersApp.openapi(
  createRoute({
    method: 'get', path: '/v1/orders/account/mine', tags: ['orders'], summary: 'Daftar order untuk email akun aktif',
    security: [{ bearerJwt: [] }], responses: { 200: { content: { 'application/json': { schema: z.array(z.unknown()) } }, description: 'OK' } },
  }),
  async (c) => {
    await requireUserId(c)
    return c.json(await orders.listManualQrisOrdersForActor(c.get('actor')))
  },
)
