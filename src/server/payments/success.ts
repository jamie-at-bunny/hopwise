import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { db } from '#/db'
import { requireSiteUser } from '#/server/session'
import { getCheckoutStatus, type CheckoutStatus } from './checkout-status'
import { getStripe } from './stripe'

/** Polled by /checkout/success. Read-only: never grants. */
export const fetchCheckoutStatus = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      sessionId: z
        .string()
        .regex(/^cs_[A-Za-z0-9_]+$/)
        .max(255),
    }),
  )
  .handler(async ({ data }): Promise<CheckoutStatus> => {
    const { user } = await requireSiteUser()
    const stripe = getStripe()
    if (!stripe) return { status: 'not_found' }
    return getCheckoutStatus({ db, stripe }, { userId: user.id, sessionId: data.sessionId })
  })
