/**
 * Shapes the storefront server functions return. Plain data only (numbers
 * for dates), so they serialise cleanly and can be imported as types by
 * client components.
 */

export type AccessState = 'none' | 'preview-only' | 'entitled' | 'admin'

export type AccessLabel = 'Bought' | 'All access' | 'Free' | 'Granted' | 'Your course'

export interface PlanSummary {
  id: string
  name: string
  description: string | null
  amount: number
  currency: string
  interval: 'month' | 'year'
  /** `£12` */
  priceLabel: string
}

export interface SubscriptionSummary {
  planName: string
  /** `£12 a month` */
  priceLabel: string
  /** Stripe status string. */
  status: string
  /** Period end in epoch ms. */
  periodEnd: number | null
  cancelAtPeriodEnd: boolean
  /** Payment failed but access continues during the grace period. */
  pastDue: boolean
}

export interface CoursePrice {
  priceAmount: number
  currency: string
  /** `£49` or `Free`. */
  priceLabel: string
  isFree: boolean
  includedInAllAccess: boolean
}

export interface CourseCard extends CoursePrice {
  id: string
  slug: string
  title: string
  summary: string | null
  thumbnailUrl: string | null
  lessonCount: number
  durationSeconds: number
  hasAccess: boolean
}

export interface StorefrontHome {
  school: { name: string; tagline: string | null; description: string | null }
  courses: CourseCard[]
  plans: PlanSummary[]
  /** Live All access (subscription or grant). */
  subscribed: boolean
  subscription: SubscriptionSummary | null
  stripeReady: boolean
  canonicalUrl: string
}

/**
 * What the player frame shows. `embed` is only ever produced after
 * `canWatchLesson` allowed the viewer.
 */
export type PlayerSource =
  | { kind: 'embed'; url: string; startAt: number }
  /** Stream is not configured here, or the lesson has a demo video id. */
  | { kind: 'unconfigured' }
  | { kind: 'processing' }
  | { kind: 'missing' }

export interface CurriculumLesson {
  id: string
  title: string
  durationSeconds: number | null
  isFreePreview: boolean
  ready: boolean
  locked: boolean
  completed: boolean
}

export interface CurriculumModule {
  id: string
  title: string
  lessons: CurriculumLesson[]
}

export interface CoursePageData {
  schoolName: string
  course: CoursePrice & {
    id: string
    slug: string
    title: string
    summary: string | null
    description: string | null
    outcomesTitle: string | null
    outcomesBody: string | null
    thumbnailUrl: string | null
    status: 'draft' | 'published'
  }
  modules: CurriculumModule[]
  lessonCount: number
  durationSeconds: number
  hasAttachments: boolean
  access: AccessState
  signedIn: boolean
  /** First free preview lesson, playable inline. */
  preview: {
    lessonId: string
    title: string
    durationSeconds: number | null
    player: PlayerSource
  } | null
  firstLessonId: string | null
  /** Where "Continue learning" goes. */
  resumeLessonId: string | null
  plans: PlanSummary[]
  subscribed: boolean
  stripeReady: boolean
  canonicalUrl: string
}

export interface LibraryCourse {
  id: string
  slug: string
  title: string
  thumbnailUrl: string | null
  lessonCount: number
  completedCount: number
  percent: number
  state: 'not_started' | 'in_progress' | 'completed'
  accessLabel: AccessLabel
  resume: {
    lessonId: string
    title: string
    /** 1-based position in the course. */
    number: number
    /** Seconds left in that lesson, when known. */
    secondsLeft: number | null
  } | null
  /** Last progress update, epoch ms. */
  lastActivityAt: number | null
}

export interface LibraryData {
  email: string
  courses: LibraryCourse[]
  /** Most recently watched course that is not finished. */
  continueWatching: LibraryCourse | null
  subscription: SubscriptionSummary | null
}

export interface LessonNav {
  id: string
  title: string
  locked: boolean
}

interface LessonBase {
  course: CoursePrice & { id: string; slug: string; title: string; status: 'draft' | 'published' }
  lesson: {
    id: string
    title: string
    description: string | null
    durationSeconds: number | null
    isFreePreview: boolean
    moduleTitle: string
    moduleNumber: number
    /** 1-based position in the whole course. */
    number: number
  }
  curriculum: CurriculumModule[]
  lessonCount: number
  completedCount: number
  previous: LessonNav | null
  next: LessonNav | null
  signedIn: boolean
  isAdmin: boolean
  plans: PlanSummary[]
  stripeReady: boolean
}

export interface LessonAllowed extends LessonBase {
  allowed: true
  reason: 'admin' | 'preview' | 'entitled'
  player: PlayerSource
  /** Lesson notes as stored (JSON string, see #/lib/lesson-content). */
  content: string | null
  /** Empty unless the viewer has the course: previews never list files. */
  attachments: Array<{ id: string; name: string; sizeBytes: number }>
  /** How many downloads the viewer would get with the course. */
  lockedDownloads: number
  progress: { positionSeconds: number; completed: boolean } | null
}

export interface LessonLocked extends LessonBase {
  allowed: false
  reason: 'signed_out' | 'not_entitled'
}

export type LessonData = LessonAllowed | LessonLocked
