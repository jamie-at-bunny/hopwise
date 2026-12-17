import { relations, sql } from 'drizzle-orm'
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

/**
 * Hopwise data model. Conventions:
 * - ids are text (`createId()` from #/lib/id)
 * - money is integer minor units + lowercase ISO currency
 * - timestamps are integer epoch ms (`timestamp_ms` -> `Date`)
 * - one deployment serves one school: `school` holds a single row (see
 *   src/server/school.ts); nothing else is scoped by it
 */

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(now)
    .$defaultFn(() => new Date())

const updatedAt = () =>
  integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(now)
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date())

export const USER_ROLES = ['admin', 'student'] as const
export type UserRole = (typeof USER_ROLES)[number]

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).default(false).notNull(),
  image: text('image'),
  /** `admin` manages the site at /admin; everyone else is a student. */
  role: text('role', { enum: USER_ROLES }).notNull().default('student'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (t) => [index('session_user_id_idx').on(t.userId)],
)

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', {
      mode: 'timestamp_ms',
    }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', {
      mode: 'timestamp_ms',
    }),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('account_user_id_idx').on(t.userId)],
)

export const verification = sqliteTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
)

/**
 * Better Auth's rate-limit store (`rateLimit.storage: 'database'`), shared by
 * every container. Better Auth owns the rows.
 */
export const rateLimit = sqliteTable('rate_limit', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: integer('last_request').notNull(),
})

/**
 * Fixed-window counters for the app's own limits (magic links per address,
 * access emails per school per day). See src/server/rate-limit.ts.
 */
export const rateLimitCounters = sqliteTable(
  'rate_limit_counters',
  {
    key: text('key').primaryKey(),
    count: integer('count').notNull(),
    windowStart: integer('window_start', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('rate_limit_counters_window_idx').on(t.windowStart)],
)

/**
 * The school's settings. Exactly one row, id `school` (see
 * src/server/school.ts), created on first use and edited in the dashboard.
 */
export const school = sqliteTable('school', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  tagline: text('tagline'),
  description: text('description'),
  brandColor: text('brand_color').notNull().default('#3F37C9'),
  logoPath: text('logo_path'),
  currency: text('currency').notNull().default('gbp'),
  stripePortalConfigurationId: text('stripe_portal_configuration_id'),
  /** Days a past-due subscriber keeps access after the period ends. */
  gracePeriodDays: integer('grace_period_days').notNull().default(7),
  /** New courses default `included_in_all_access` to this. */
  allAccessAutoInclude: integer('all_access_auto_include', { mode: 'boolean' }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/**
 * Secrets the server obtains for itself at runtime, such as the signing
 * secret of the Stripe webhook endpoint it creates. Never sent to a browser.
 */
export const secrets = sqliteTable('secrets', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  createdAt: createdAt(),
})

export const COURSE_STATUSES = ['draft', 'published'] as const

export const courses = sqliteTable(
  'courses',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    description: text('description'),
    outcomesTitle: text('outcomes_title'),
    outcomesBody: text('outcomes_body'),
    thumbnailPath: text('thumbnail_path'),
    status: text('status', { enum: COURSE_STATUSES }).notNull().default('draft'),
    /** 0 = free. */
    priceAmount: integer('price_amount').notNull().default(0),
    currency: text('currency').notNull().default('gbp'),
    includedInAllAccess: integer('included_in_all_access', { mode: 'boolean' }).notNull().default(true),
    position: integer('position').notNull().default(0),
    publishedAt: integer('published_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('courses_slug_unique').on(t.slug), index('courses_position_idx').on(t.position)],
)

export const modules = sqliteTable(
  'modules',
  {
    id: text('id').primaryKey(),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => [index('modules_course_position_idx').on(t.courseId, t.position)],
)

export const VIDEO_STATUSES = ['none', 'uploading', 'processing', 'ready', 'failed'] as const
export type VideoStatus = (typeof VIDEO_STATUSES)[number]

export const lessons = sqliteTable(
  'lessons',
  {
    id: text('id').primaryKey(),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    moduleId: text('module_id')
      .notNull()
      .references(() => modules.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** Short plain-text summary. Public: shown on the locked lesson page too. */
    description: text('description'),
    /**
     * Lesson notes: a sanitised Tiptap document as a JSON string (see
     * #/lib/lesson-content). Only sent to viewers who may watch the lesson.
     */
    content: text('content'),
    position: integer('position').notNull().default(0),
    isFreePreview: integer('is_free_preview', { mode: 'boolean' }).notNull().default(false),
    /** Bunny Stream video guid. */
    videoId: text('video_id'),
    videoFilename: text('video_filename'),
    videoStatus: text('video_status', { enum: VIDEO_STATUSES }).notNull().default('none'),
    /** 0-100. */
    encodeProgress: integer('encode_progress').notNull().default(0),
    durationSeconds: integer('duration_seconds'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('lessons_course_id_idx').on(t.courseId),
    index('lessons_module_position_idx').on(t.moduleId, t.position),
    index('lessons_video_id_idx').on(t.videoId),
  ],
)

export const attachments = sqliteTable(
  'attachments',
  {
    id: text('id').primaryKey(),
    lessonId: text('lesson_id')
      .notNull()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    storagePath: text('storage_path').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    contentType: text('content_type'),
    createdAt: createdAt(),
  },
  (t) => [index('attachments_lesson_id_idx').on(t.lessonId)],
)

export const UPLOAD_KINDS = ['attachment', 'course-thumbnail', 'logo'] as const
export type UploadKind = (typeof UPLOAD_KINDS)[number]
export const UPLOAD_STATUSES = ['pending', 'confirmed', 'rejected'] as const

/**
 * Direct browser uploads to Bunny Storage (src/server/courses/uploads.ts).
 * createUpload records the row and presigns a PUT to `upload_key`, a
 * staging key; confirmUpload checks the object, copies it to
 * `storage_path` (which the browser never had a URL for) and points the
 * attachment, thumbnail or logo at it. lesson_id / course_id are plain
 * columns, not foreign keys: a lesson can be deleted while its upload is
 * pending, and the stale row is swept up with the others after 24 hours.
 */
export const uploads = sqliteTable(
  'uploads',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: UPLOAD_KINDS }).notNull(),
    lessonId: text('lesson_id'),
    courseId: text('course_id'),
    /** Staging key the presigned PUT writes to. */
    uploadKey: text('upload_key').notNull(),
    /** Final key, chosen by the server; the CDN serves this one. */
    storagePath: text('storage_path').notNull(),
    filename: text('filename').notNull(),
    declaredSize: integer('declared_size').notNull(),
    /** The exact Content-Type signed into the PUT. */
    contentType: text('content_type').notNull(),
    status: text('status', { enum: UPLOAD_STATUSES }).notNull().default('pending'),
    /** Size from HEAD once confirmed. */
    sizeBytes: integer('size_bytes'),
    error: text('error'),
    /** Lease while a confirm is checking the object (stops two at once). */
    checkingAt: integer('checking_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
    confirmedAt: integer('confirmed_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('uploads_created_idx').on(t.createdAt)],
)

export const PLAN_INTERVALS = ['month', 'year'] as const

/**
 * Subscription tiers. One "All access" tier, modelled as up
 * to two rows (a monthly and a yearly price), unique on interval.
 */
export const plans = sqliteTable(
  'plans',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    amount: integer('amount').notNull(),
    currency: text('currency').notNull().default('gbp'),
    interval: text('interval', { enum: PLAN_INTERVALS }).notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    /** Product + Price on the school's Stripe account. */
    stripeProductId: text('stripe_product_id'),
    stripePriceId: text('stripe_price_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('plans_interval_unique').on(t.interval)],
)

/** Stripe customers, one per user. */
export const stripeCustomers = sqliteTable(
  'stripe_customers',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    stripeCustomerId: text('stripe_customer_id').notNull(),
  },
  (t) => [index('stripe_customers_customer_idx').on(t.stripeCustomerId)],
)

export const ORDER_STATUSES = ['paid', 'refunded', 'disputed'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

export const orders = sqliteTable(
  'orders',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id),
    stripeCheckoutSessionId: text('stripe_checkout_session_id'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    amount: integer('amount').notNull(),
    currency: text('currency').notNull(),
    status: text('status', { enum: ORDER_STATUSES }).notNull().default('paid'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('orders_checkout_session_unique').on(t.stripeCheckoutSessionId),
    index('orders_payment_intent_idx').on(t.stripePaymentIntentId),
    index('orders_created_idx').on(t.createdAt),
    index('orders_user_id_idx').on(t.userId),
    index('orders_course_id_idx').on(t.courseId),
  ],
)

export const subscriptions = sqliteTable(
  'subscriptions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    planId: text('plan_id')
      .notNull()
      .references(() => plans.id),
    stripeSubscriptionId: text('stripe_subscription_id').notNull(),
    stripeCustomerId: text('stripe_customer_id'),
    /** Stripe's status string: active, trialing, past_due, canceled, ... */
    status: text('status').notNull(),
    currentPeriodStart: integer('current_period_start', { mode: 'timestamp_ms' }),
    currentPeriodEnd: integer('current_period_end', { mode: 'timestamp_ms' }),
    /**
     * End of the last period known to be paid for. Moves forward only while
     * the subscription is active or trialing; past_due and unpaid keep it,
     * so access can never run on into an unpaid period.
     */
    paidThrough: integer('paid_through', { mode: 'timestamp_ms' }),
    cancelAtPeriodEnd: integer('cancel_at_period_end', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('subscriptions_stripe_id_unique').on(t.stripeSubscriptionId),
    index('subscriptions_status_idx').on(t.status),
    index('subscriptions_user_id_idx').on(t.userId),
    index('subscriptions_plan_id_idx').on(t.planId),
  ],
)

export const ENTITLEMENT_SCOPES = ['course', 'all_access'] as const
export type EntitlementScope = (typeof ENTITLEMENT_SCOPES)[number]
export const ENTITLEMENT_SOURCES = ['purchase', 'subscription', 'grant', 'free'] as const
export type EntitlementSource = (typeof ENTITLEMENT_SOURCES)[number]
export const ENTITLEMENT_STATUSES = ['active', 'revoked'] as const

/**
 * The only thing access checks consult. Write it through the helpers in
 * src/server/entitlements.ts, never directly.
 */
export const entitlements = sqliteTable(
  'entitlements',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    scope: text('scope', { enum: ENTITLEMENT_SCOPES }).notNull(),
    /** null for all_access. */
    courseId: text('course_id').references(() => courses.id, {
      onDelete: 'cascade',
    }),
    source: text('source', { enum: ENTITLEMENT_SOURCES }).notNull(),
    /** order id / subscription id / null. */
    sourceId: text('source_id'),
    status: text('status', { enum: ENTITLEMENT_STATUSES }).notNull().default('active'),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    revokedReason: text('revoked_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Identity (user, scope, course, source, source id) is enforced
    // by the upsert helpers in src/server/entitlements.ts; SQLite unique
    // indexes treat NULLs as distinct, so a plain constraint cannot do it.
    index('entitlements_identity_idx').on(t.userId, t.scope, t.courseId, t.source, t.sourceId),
    index('entitlements_user_status_idx').on(t.userId, t.status),
    index('entitlements_source_idx').on(t.source, t.sourceId),
    index('entitlements_course_id_idx').on(t.courseId),
  ],
)

export const progress = sqliteTable(
  'progress',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    courseId: text('course_id')
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    lessonId: text('lesson_id')
      .notNull()
      .references(() => lessons.id, { onDelete: 'cascade' }),
    positionSeconds: integer('position_seconds').notNull().default(0),
    durationSeconds: integer('duration_seconds'),
    completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.lessonId] }), index('progress_user_course_idx').on(t.userId, t.courseId)],
)

export const WEBHOOK_PROVIDERS = ['stripe', 'bunny_stream'] as const
export const WEBHOOK_STATUSES = ['received', 'processed', 'failed', 'ignored', 'processing'] as const

export const webhookEvents = sqliteTable(
  'webhook_events',
  {
    /** `{provider}:{event_id}`. */
    id: text('id').primaryKey(),
    provider: text('provider', { enum: WEBHOOK_PROVIDERS }).notNull(),
    type: text('type').notNull(),
    /** Stripe account id (when sent), or the Stream library id. */
    account: text('account'),
    payload: text('payload').notNull(),
    status: text('status', { enum: WEBHOOK_STATUSES }).notNull().default('received'),
    error: text('error'),
    receivedAt: integer('received_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(now)
      .$defaultFn(() => new Date()),
    processedAt: integer('processed_at', { mode: 'timestamp_ms' }),
    /** When a worker claimed the event (status `processing`); a stale claim can be taken over. */
    claimedAt: integer('claimed_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('webhook_events_received_idx').on(t.provider, t.receivedAt)],
)

export const CHECKOUT_KINDS = ['course', 'plan'] as const
export type CheckoutKind = (typeof CHECKOUT_KINDS)[number]

/**
 * Checkout Sessions we created, so a second Buy or Subscribe press (another
 * tab, a double click) reuses a session that is still open instead of
 * opening a second payment.
 */
export const checkoutSessions = sqliteTable(
  'checkout_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: CHECKOUT_KINDS }).notNull(),
    /** Course id or plan id. */
    targetId: text('target_id').notNull(),
    stripeSessionId: text('stripe_session_id').notNull(),
    url: text('url').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('checkout_sessions_lookup_idx').on(t.userId, t.kind, t.targetId, t.createdAt)],
)

export const DISCOUNT_KINDS = ['percent', 'amount'] as const

/** `all`: any paid course and All access. `course`: one course. `all_access`: plans only. */
export const DISCOUNT_SCOPES = ['all', 'course', 'all_access'] as const

/**
 * Codes a creator hands out ("SPRING20"). Buyers enter one on the storefront
 * before paying; the checkout then carries it as a Stripe coupon (see
 * #/server/payments/discounts). A code
 * cannot be edited once made, only turned off or deleted, because the
 * Stripe coupon behind it cannot change either. On a subscription it takes
 * money off the first payment only.
 */
export const discountCodes = sqliteTable(
  'discount_codes',
  {
    id: text('id').primaryKey(),
    /** Upper case, unique. */
    code: text('code').notNull(),
    kind: text('kind', { enum: DISCOUNT_KINDS }).notNull(),
    /** 1-99, for `percent`. */
    percentOff: integer('percent_off'),
    /** Minor units of `currency`, for `amount`. */
    amountOff: integer('amount_off'),
    /** The school's currency when the code was made. Amount codes only work on prices in it. */
    currency: text('currency').notNull(),
    scope: text('scope', { enum: DISCOUNT_SCOPES }).notNull().default('all'),
    /** Set when `scope` is `course`. */
    courseId: text('course_id').references(() => courses.id, { onDelete: 'cascade' }),
    /** Null: no limit. */
    maxRedemptions: integer('max_redemptions'),
    /** Null: never expires. */
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    /** The Stripe coupon behind the code, made on first use. */
    stripeCouponId: text('stripe_coupon_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('discount_codes_code_unique').on(t.code)],
)

/**
 * One row per paid checkout that used a code, written by the Stripe webhook
 * (unique on the Checkout Session, so a replayed event counts once). Keeps
 * the code's text so the history survives the code being deleted.
 */
export const discountRedemptions = sqliteTable(
  'discount_redemptions',
  {
    id: text('id').primaryKey(),
    discountCodeId: text('discount_code_id').references(() => discountCodes.id, {
      onDelete: 'set null',
    }),
    code: text('code').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: CHECKOUT_KINDS }).notNull(),
    /** Course id or plan id. */
    targetId: text('target_id').notNull(),
    stripeCheckoutSessionId: text('stripe_checkout_session_id').notNull(),
    /** What the code took off, in minor units. */
    amountDiscounted: integer('amount_discounted').notNull().default(0),
    currency: text('currency').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('discount_redemptions_session_unique').on(t.stripeCheckoutSessionId),
    index('discount_redemptions_code_idx').on(t.discountCodeId),
    index('discount_redemptions_created_idx').on(t.createdAt),
  ],
)

export const activity = sqliteTable(
  'activity',
  {
    id: text('id').primaryKey(),
    /** Machine-readable kind, e.g. `order.paid`, `subscription.created`. */
    type: text('type').notNull(),
    title: text('title').notNull(),
    detail: text('detail'),
    createdAt: createdAt(),
  },
  (t) => [index('activity_created_idx').on(t.createdAt)],
)

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  entitlements: many(entitlements),
  orders: many(orders),
  subscriptions: many(subscriptions),
}))

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}))

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.userId], references: [user.id] }),
}))

export const coursesRelations = relations(courses, ({ many }) => ({
  modules: many(modules),
  lessons: many(lessons),
  orders: many(orders),
  entitlements: many(entitlements),
}))

export const modulesRelations = relations(modules, ({ one, many }) => ({
  course: one(courses, { fields: [modules.courseId], references: [courses.id] }),
  lessons: many(lessons),
}))

export const lessonsRelations = relations(lessons, ({ one, many }) => ({
  course: one(courses, { fields: [lessons.courseId], references: [courses.id] }),
  module: one(modules, { fields: [lessons.moduleId], references: [modules.id] }),
  attachments: many(attachments),
  progress: many(progress),
}))

export const attachmentsRelations = relations(attachments, ({ one }) => ({
  lesson: one(lessons, {
    fields: [attachments.lessonId],
    references: [lessons.id],
  }),
}))

export const plansRelations = relations(plans, ({ many }) => ({
  subscriptions: many(subscriptions),
}))

export const stripeCustomersRelations = relations(stripeCustomers, ({ one }) => ({
  user: one(user, { fields: [stripeCustomers.userId], references: [user.id] }),
}))

export const ordersRelations = relations(orders, ({ one }) => ({
  user: one(user, { fields: [orders.userId], references: [user.id] }),
  course: one(courses, { fields: [orders.courseId], references: [courses.id] }),
}))

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  user: one(user, { fields: [subscriptions.userId], references: [user.id] }),
  plan: one(plans, { fields: [subscriptions.planId], references: [plans.id] }),
}))

export const entitlementsRelations = relations(entitlements, ({ one }) => ({
  user: one(user, { fields: [entitlements.userId], references: [user.id] }),
  course: one(courses, {
    fields: [entitlements.courseId],
    references: [courses.id],
  }),
}))

export const progressRelations = relations(progress, ({ one }) => ({
  user: one(user, { fields: [progress.userId], references: [user.id] }),
  course: one(courses, { fields: [progress.courseId], references: [courses.id] }),
  lesson: one(lessons, { fields: [progress.lessonId], references: [lessons.id] }),
}))

export type User = typeof user.$inferSelect
export type Session = typeof session.$inferSelect
export type School = typeof school.$inferSelect
export type NewSchool = typeof school.$inferInsert
export type Course = typeof courses.$inferSelect
export type NewCourse = typeof courses.$inferInsert
export type Module = typeof modules.$inferSelect
export type NewModule = typeof modules.$inferInsert
export type Lesson = typeof lessons.$inferSelect
export type NewLesson = typeof lessons.$inferInsert
export type Attachment = typeof attachments.$inferSelect
export type Upload = typeof uploads.$inferSelect
export type Plan = typeof plans.$inferSelect
export type NewPlan = typeof plans.$inferInsert
export type Order = typeof orders.$inferSelect
export type Subscription = typeof subscriptions.$inferSelect
export type NewSubscription = typeof subscriptions.$inferInsert
export type Entitlement = typeof entitlements.$inferSelect
export type Progress = typeof progress.$inferSelect
export type Activity = typeof activity.$inferSelect
export type DiscountCode = typeof discountCodes.$inferSelect
