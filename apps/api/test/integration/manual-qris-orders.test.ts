import { SignJWT } from 'jose'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { env } from '../../src/env'
import { buildApp } from '../../src/app'

const TEST_ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:54329/postgres'
const adminUserId = crypto.randomUUID()
const buyerUserId = crypto.randomUUID()
const householdId = crypto.randomUUID()
const adminEmail = `qris-admin-${crypto.randomUUID()}@example.test`
const buyerEmail = `qris-buyer-${crypto.randomUUID()}@example.test`

async function canConnect() {
  try {
    const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 })
    await sql`select 1`
    await sql.end()
    return true
  } catch {
    return false
  }
}

async function jwtFor(userId: string, email: string) {
  return new SignJWT({ sub: userId, email, aud: 'authenticated', role: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET!))
}

const dbReachable = await canConnect()

describe.skipIf(!dbReachable || process.env.CI === 'true')('manual QRIS subscription flow (dummy household DB integration)', () => {
  const admin = postgres(TEST_ADMIN_DATABASE_URL, { prepare: false, max: 1 })
  const app = buildApp()
  let adminToken = ''
  let buyerToken = ''

  beforeAll(async () => {
    await admin`
      insert into auth.users (id, email) values
        (${adminUserId}, ${adminEmail}),
        (${buyerUserId}, ${buyerEmail})
      on conflict (id) do update set email = excluded.email
    `
    await admin`
      insert into households (id, name, created_by, plan_tier, plan_expires_at, entitlements)
      values (${householdId}, 'QRIS Test Household', ${adminUserId}, 'free', null, '{}'::jsonb)
    `
    await admin`
      insert into household_members (household_id, user_id, display_name, role) values
        (${householdId}, ${adminUserId}, 'Admin Test', 'owner'),
        (${householdId}, ${buyerUserId}, 'Pembeli Test', 'member')
    `
    env.SUPERADMIN_EMAILS.push(adminEmail.toLowerCase())
    adminToken = await jwtFor(adminUserId, adminEmail)
    buyerToken = await jwtFor(buyerUserId, buyerEmail)
  })

  afterAll(async () => {
    const idx = env.SUPERADMIN_EMAILS.indexOf(adminEmail.toLowerCase())
    if (idx >= 0) env.SUPERADMIN_EMAILS.splice(idx, 1)
    await admin`delete from audit_log where actor_member_id in (select id from household_members where household_id = ${householdId})`
    await admin`delete from manual_qris_orders where buyer_email in (${buyerEmail.toLowerCase()})`
    await admin`delete from household_members where household_id = ${householdId}`
    await admin`delete from households where id = ${householdId}`
    await admin`delete from auth.users where id in (${adminUserId}, ${buyerUserId})`
    await admin.end()
  })

  it('creates catalog-priced invoices, accepts payment notice, activates and stacks plans, and keeps approval idempotent', async () => {
    const catalogResponse = await app.request('/v1/orders/catalog')
    expect(catalogResponse.status).toBe(200)
    const catalog = await catalogResponse.json()
    expect(catalog.map((plan: { amount_idr: number }) => plan.amount_idr)).toEqual([9000, 29000, 59000])

    const maliciousCreate = await app.request('/v1/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan_code: 'ast-sachet',
        amount_idr: 1,
        duration_days: 365,
        buyer_name: 'Pembeli Test',
        buyer_email: buyerEmail,
        buyer_contact: '081234567890',
      }),
    })
    expect(maliciousCreate.status).toBe(201)
    const firstOrder = await maliciousCreate.json()
    expect(firstOrder.invoice_id).toMatch(/^INV-KB-QRIS-AST-SACHET-/)
    expect(firstOrder.amount_idr).toBe(9000)
    expect(firstOrder.duration_days).toBe(7)
    expect(firstOrder.qris_asset).toBe('/qris/qris-9000.jpg')
    expect(firstOrder.status).toBe('menunggu_pembayaran')
    const invoiceStatus = await app.request(`/v1/orders/${encodeURIComponent(firstOrder.invoice_id)}`)
    expect(invoiceStatus.status).toBe(200)
    expect((await invoiceStatus.json()).status).toBe('menunggu_pembayaran')

    const pendingVerification = await app.request(`/v1/orders/${encodeURIComponent(firstOrder.invoice_id)}/paid`, { method: 'POST' })
    expect(pendingVerification.status).toBe(200)
    expect((await pendingVerification.json()).status).toBe('menunggu_verifikasi')

    const approvalHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Household-Id': householdId }
    const adminOrderList = await app.request('/v1/admin/manual-qris-orders', { headers: approvalHeaders })
    expect(adminOrderList.status).toBe(200)
    expect((await adminOrderList.json()).some((order: { invoice_id: string; matching_households: { id: string }[] }) =>
      order.invoice_id === firstOrder.invoice_id && order.matching_households.some((item) => item.id === householdId),
    )).toBe(true)
    const firstApproval = await app.request(`/v1/admin/manual-qris-orders/${firstOrder.id}/approve`, {
      method: 'POST', headers: approvalHeaders, body: JSON.stringify({ household_id: householdId }),
    })
    expect(firstApproval.status).toBe(200)
    const firstActivation = await firstApproval.json()
    expect(firstActivation.status).toBe('disetujui')
    expect(firstActivation.idempotent).toBe(false)

    const buyerHeaders = { Authorization: `Bearer ${buyerToken}`, 'Content-Type': 'application/json', 'X-Household-Id': householdId }
    const householdAfterFirst = await app.request('/v1/households/current', { headers: buyerHeaders })
    expect(householdAfterFirst.status).toBe(200)
    const firstPlan = (await householdAfterFirst.json()).plan
    expect(firstPlan.tier).toBe('pro')
    expect(firstPlan.is_active).toBe(true)
    const firstExpiry = Date.parse(firstPlan.expires_at)
    expect(firstExpiry).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000)
    expect(firstExpiry).toBeLessThan(Date.now() + 8 * 24 * 60 * 60 * 1000)

    const secondApprovalOfFirst = await app.request(`/v1/admin/manual-qris-orders/${firstOrder.id}/approve`, {
      method: 'POST', headers: approvalHeaders, body: JSON.stringify({ household_id: householdId }),
    })
    expect(secondApprovalOfFirst.status).toBe(200)
    expect((await secondApprovalOfFirst.json()).idempotent).toBe(true)
    const householdAfterDuplicate = await app.request('/v1/households/current', { headers: buyerHeaders })
    expect(Date.parse((await householdAfterDuplicate.json()).plan.expires_at)).toBe(firstExpiry)

    const secondCreate = await app.request('/v1/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan_code: 'ast-hemat', buyer_name: 'Pembeli Test', buyer_email: buyerEmail, buyer_contact: '081234567890' }),
    })
    expect(secondCreate.status).toBe(201)
    const secondOrder = await secondCreate.json()
    expect(secondOrder.amount_idr).toBe(29000)
    expect(secondOrder.duration_days).toBe(30)
    expect(secondOrder.qris_asset).toBe('/qris/qris-29000.jpg')
    const secondPaid = await app.request(`/v1/orders/${encodeURIComponent(secondOrder.invoice_id)}/paid`, { method: 'POST' })
    expect((await secondPaid.json()).status).toBe('menunggu_verifikasi')
    const secondAdminApproval = await app.request(`/v1/admin/manual-qris-orders/${secondOrder.id}/approve`, {
      method: 'POST', headers: approvalHeaders, body: JSON.stringify({ household_id: householdId }),
    })
    expect(secondAdminApproval.status).toBe(200)
    const secondActivation = await secondAdminApproval.json()
    expect(secondActivation.idempotent).toBe(false)

    const householdAfterSecond = await app.request('/v1/households/current', { headers: buyerHeaders })
    const secondExpiry = Date.parse((await householdAfterSecond.json()).plan.expires_at)
    expect(secondExpiry).toBeGreaterThan(firstExpiry + 29 * 24 * 60 * 60 * 1000)
    expect(secondExpiry).toBeLessThan(firstExpiry + 31 * 24 * 60 * 60 * 1000)

    const secondDuplicateApproval = await app.request(`/v1/admin/manual-qris-orders/${secondOrder.id}/approve`, {
      method: 'POST', headers: approvalHeaders, body: JSON.stringify({ household_id: householdId }),
    })
    expect(secondDuplicateApproval.status).toBe(200)
    expect((await secondDuplicateApproval.json()).idempotent).toBe(true)
    const householdAfterSecondDuplicate = await app.request('/v1/households/current', { headers: buyerHeaders })
    expect(Date.parse((await householdAfterSecondDuplicate.json()).plan.expires_at)).toBe(secondExpiry)

    const mine = await app.request('/v1/orders/account/mine', { headers: buyerHeaders })
    expect(mine.status).toBe(200)
    expect((await mine.json()).map((order: { invoice_id: string }) => order.invoice_id)).toContain(secondOrder.invoice_id)
  })
})
