import { z } from '@hono/zod-openapi'

export const PaidPlanCodeSchema = z.enum(['ast-sachet', 'ast-hemat', 'ast-keluarga'])

export const CreateManualQrisOrderBodySchema = z.object({
  plan_code: PaidPlanCodeSchema,
  buyer_name: z.string().trim().min(2).max(120),
  buyer_email: z.string().trim().email().max(254),
  buyer_contact: z.string().trim().min(4).max(100),
})

export const ApproveManualQrisOrderBodySchema = z.object({
  household_id: z.string().uuid(),
})

export const RejectManualQrisOrderBodySchema = z.object({
  reason: z.string().trim().max(500).optional(),
})
