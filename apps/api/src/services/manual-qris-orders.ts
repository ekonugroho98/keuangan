import { ApiError } from '@karaya/shared/errors'
import { PAID_PLAN_CATALOG, type PaidPlanCode } from '@karaya/shared/pricing'
import type { Actor } from '../auth/actor'
import { requireSql } from '../db/client'
import { mapDbError } from '../db/errors'
import { withActor } from '../db/tx'

export interface ManualQrisOrder {
  id: string
  invoice_id: string
  plan_code: PaidPlanCode
  plan_name: string
  amount_idr: number
  duration_days: number
  qris_asset: string
  status: 'menunggu_pembayaran' | 'menunggu_verifikasi' | 'disetujui' | 'ditolak'
  payment_reported_at?: string | null
  reviewed_at?: string | null
  reviewer_note?: string | null
  active_until?: string | null
  created_at: string
  [key: string]: unknown
}

async function callUnverified<T>(query: () => Promise<T>): Promise<T> {
  try {
    return await query()
  } catch (err) {
    if (err instanceof ApiError) throw err
    throw mapDbError(err)
  }
}

function makeInvoiceId(planCode: PaidPlanCode) {
  const now = new Date()
  const month = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  const token = globalThis.crypto.randomUUID().replaceAll('-', '').toUpperCase()
  return `INV-KB-QRIS-${planCode.toUpperCase()}-${month}-${token}`
}

export async function createManualQrisOrder(input: {
  plan_code: PaidPlanCode
  buyer_name: string
  buyer_email: string
  buyer_contact: string
}) {
  const plan = PAID_PLAN_CATALOG[input.plan_code]
  const invoiceId = makeInvoiceId(input.plan_code)
  return callUnverified(async () => {
    const sql = requireSql()
    const [row] = await sql<{ result: ManualQrisOrder }[]>`
      select public.create_manual_qris_order(
        ${invoiceId}, ${plan.code}, ${plan.name}, ${plan.amountIdr}, ${plan.durationDays},
        ${plan.qrisAsset}, ${input.buyer_name}, ${input.buyer_email.toLowerCase()}, ${input.buyer_contact}
      ) as result
    `
    return row!.result
  })
}

export async function getManualQrisOrder(invoiceId: string) {
  return callUnverified(async () => {
    const sql = requireSql()
    const [row] = await sql<{ result: ManualQrisOrder | null }[]>`
      select public.get_manual_qris_order(${invoiceId}) as result
    `
    if (!row?.result) throw ApiError.fromCode('order_not_found')
    return row.result
  })
}

export async function markManualQrisOrderPaid(invoiceId: string) {
  return callUnverified(async () => {
    const sql = requireSql()
    const [row] = await sql<{ result: ManualQrisOrder }[]>`
      select public.mark_manual_qris_order_paid(${invoiceId}) as result
    `
    return row!.result
  })
}

export async function listManualQrisOrdersForActor(actor: Actor) {
  return withActor(actor, async (tx) => {
    const [row] = await tx<{ orders: ManualQrisOrder[] }[]>`
      select public.list_manual_qris_orders_for_current_user() as orders
    `
    return row?.orders ?? []
  })
}
