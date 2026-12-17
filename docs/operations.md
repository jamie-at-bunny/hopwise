# Operations

How the app behaves around money and access once it is live, as
implemented. Code references are to `src/server/payments/` unless noted.

## Refunds

- Refund from the dashboard (Students > the order > Refund, `refundOrder`
  in `actions.ts`) or from the Stripe dashboard. The dashboard refunds the
  full amount, with an idempotency key per order.
- The refund call does not change access by itself. Access is removed when
  Stripe sends `charge.refunded`: a **full** refund marks the order
  `refunded` and revokes that order's entitlement; a **partial** refund keeps
  access and is noted in the activity feed.
- Subscription payments are not refunded from the dashboard. Cancelling a
  subscription (Subscriptions page) either ends it now or at period end, and
  access follows the subscription status from the webhook.

## Disputes

- `charge.dispute.created` / `.closed`: while a dispute is open
  (`needs_response`, `under_review`, appeals) or lost, the order is marked
  `disputed` and its access is revoked. If the dispute is won, or closes as a
  warning or is prevented, the order goes back to `paid` and access is
  granted again.
- The disputed amount and fee come out of your Stripe balance. Respond to
  the dispute in the Stripe dashboard.

## What revokes access

Only these change the `entitlements` table:

| Event | Effect |
| --- | --- |
| Full refund (`charge.refunded`) | Purchase access revoked |
| Dispute opened or lost | Purchase access revoked |
| Dispute won | Purchase access restored |
| Subscription `canceled`, `incomplete`, `incomplete_expired`, `paused` | All access revoked |
| Subscription `active`, `trialing` | All access kept, expiring at the current period end plus the grace period |
| Subscription `past_due`, `unpaid` | All access kept only until the end of the last paid period plus the grace period |
| An admin revokes a manual grant or free enrolment | That entitlement revoked |

Paid access cannot be revoked by hand: refund the order or cancel the
subscription instead, so Stripe and the app never disagree.

## Failed renewals

When a renewal payment fails, Stripe has already moved the subscription on
to the new period and marks it `past_due`. That new period is unpaid, so
the app never uses its end date. Each subscription row keeps `paid_through`,
the end of the last period known to be paid: it moves forward only while the
subscription is `active` or `trialing`, and stays put while it is `past_due`
or `unpaid`, however many times Stripe rolls the period forward during
dunning. `setSubscriptionEntitlement` (`src/server/entitlements.ts`) is the
one place that turns this into access:

- renewal fails: access ends at the old period end plus the school's grace
  days, and the "payment did not go through" email promises exactly that
  date (or says access is paused when it has already passed);
- further `past_due` events, retries and new periods do not move it;
- the payment goes through: the subscription is `active` again and access
  runs to the new period end plus grace;
- Stripe leaves it `past_due` or marks it `unpaid` for months: access stays
  ended; cancelling it revokes the entitlement.

A subscription first seen already `past_due` gets the start of its current
period as `paid_through`. Changing the grace period re-applies it to every
live and past-due subscriber.

## Duplicate payments

- A second Buy or Subscribe press (another tab, a double click) within 30
  minutes gets the same Stripe Checkout page if that session is still open
  and for the same price (`checkout_sessions`). Once it has been paid, a new
  checkout is refused with "your payment is being confirmed" until the
  webhook lands.
- A subscription in `incomplete` (first payment still being confirmed)
  blocks a new All access checkout, like a live one.
- If a student still ends up with two live All access subscriptions, the
  activity feed shows "Student is paying for All access twice" once. Cancel
  the newer one on the Subscriptions page; refunding its payment is done in
  Stripe.

## Granting access by hand

Students > Grant access: enter an email and choose a course or All access.
The student account is created if needed, made a member of the school, and
given a `grant` entitlement (repeating the grant is harmless). Optionally
they get an email with a link to their library: at most 100 of these emails
a day (counted in the database across containers). Past the limit the grant
still happens and you are told the email was not sent. Revoke from the same page.

## VAT and sales tax

You are the seller, so VAT and sales tax on your sales are yours to handle.
The app does not calculate or collect tax today. Stripe Tax could be added by
passing `automatic_tax` on Checkout; that is not built.

## Webhooks: idempotency and replay

- Stripe events arrive at `/api/stripe/webhook`. The signature is checked on
  the raw body, then the event is stored in `webhook_events` with id
  `stripe:{event.id}` and **claimed** (status `processing`) in one atomic
  statement before it is handled.
- A repeat of an event already `processed` or `ignored`, or one another
  delivery is processing right now, is acknowledged and skipped, so two
  simultaneous deliveries give one order, one entitlement and one receipt.
  An event that `failed` is retried when Stripe redelivers it; the route
  answers 500 on failure so Stripe keeps retrying (for up to three days in
  live mode). A `processing` claim older than 5 minutes (a crashed
  container) is taken over by the next delivery.
- Handlers treat each event as "something changed": they fetch the current
  session, subscription, charge or dispute from Stripe and upsert from it.
  Order of delivery does not matter.
- To replay: in the Stripe dashboard open the event and press Resend, or
  `stripe events resend evt_...`. Failed events and their errors are in
  `webhook_events` (`status = 'failed'`).
- Stream webhooks (`/api/bunny/stream-webhook`) are verified with the
  library's read-only key and deduplicated the same way (`bunny_stream:...`).

## File uploads

Attachments, thumbnails and logos go from the browser straight to Bunny
Storage over S3 with presigned URLs; the app only signs the upload and checks
the file afterwards ([Courses and video](architecture.md#courses-and-video)). Each upload is a row in
`uploads` (`pending`, `confirmed` or `rejected`, with the reason in `error`).

- **Every upload fails with "Storage refused the upload"**: the zone does not
  have S3 compatibility (it can only be chosen when the zone is created, so
  create a new zone and move the files), or `BUNNY_STORAGE_REGION` is not the
  zone's primary region, or the password is wrong. Bunny answers `403` with
  `SignatureDoesNotMatch`, `AccessDenied` or `ServiceUnavailable`; the
  browser console shows which.
- **A file was refused**: look up the row by file name; `error` holds the
  message shown (too large, not the declared size, not a real PNG, JPEG or
  WebP image). Rejected files are already deleted.
- **Leftovers**: uploads never confirmed (tab closed, cancelled) keep a
  `pending` row and possibly a file under `uploads/`. They
  are deleted the next time an upload starts a day or more later. Rows whose
  files could not be deleted are retried on the next sweep.

## Rate limits

All counters are in the database, so every container shares them.

| What | Limit | When exceeded |
| --- | --- | --- |
| Sign-in links per email address | 5 an hour | Same response, no email sent |
| Magic-link requests and verifications per IP and path (Better Auth) | 5 a minute | 429 "Too many links requested" |
| Other Better Auth sign-in endpoints per IP (Better Auth defaults) | 3 per 10 seconds | 429 |
| Access emails from Grant access | 100 a day | Access granted, email not sent, admin told |
| File uploads started | 300 an hour | Upload refused, admin told to try later |

Better Auth's limits run in production only (its own default) and key on
`X-Real-IP`, which Bunny's CDN sets to the visitor's address.
