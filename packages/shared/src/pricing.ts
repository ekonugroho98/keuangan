/**
 * One source of truth for the three existing paid Kelola plans.
 * Prices are final as confirmed by PARTIMAH and Aulia on 2026-12-19.
 */
export const PAID_PLAN_CATALOG = {
  'ast-sachet': {
    code: 'ast-sachet',
    name: 'Paket Sachet Coba Dulu',
    durationDays: 7,
    amountIdr: 9_000,
    qrisAsset: '/qris/qris-9000.jpg',
    includesWhatsAppGroup: false,
  },
  'ast-hemat': {
    code: 'ast-hemat',
    name: 'Paket Hemat Bulanan',
    durationDays: 30,
    amountIdr: 29_000,
    qrisAsset: '/qris/qris-29000.jpg',
    includesWhatsAppGroup: false,
  },
  'ast-keluarga': {
    code: 'ast-keluarga',
    name: 'Paket Lengkap Keluarga',
    durationDays: 30,
    amountIdr: 59_000,
    qrisAsset: '/qris/qris-59000.jpg',
    includesWhatsAppGroup: true,
  },
} as const

export type PaidPlanCode = keyof typeof PAID_PLAN_CATALOG

export function formatIdr(amount: number): string {
  return `Rp ${new Intl.NumberFormat('id-ID').format(amount)}`
}
