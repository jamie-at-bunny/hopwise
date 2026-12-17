import { createServerFn } from '@tanstack/react-start'
import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/db'
import { courses, school as schoolTable } from '#/db/schema'
import { features } from '#/lib/env'
import { logActivity } from '#/server/activity'
import { imageUrl } from '#/server/bunny/images'
import { deleteObject } from '#/server/bunny/s3'
import { requireAdmin } from '#/server/session'
import { SCHOOL_ID, invalidateSchoolCache, siteHost, siteUrl } from '#/server/school'

/** Every handler starts with requireAdmin(). */

export interface SitePageData {
  school: {
    name: string
    tagline: string | null
    description: string | null
    brandColor: string
    logoPath: string | null
    logoUrl: string | null
    url: string
    host: string
  }
  features: { storage: boolean }
  /** First published course, for the branding preview card. */
  previewCourse: { title: string; priceAmount: number; currency: string } | null
}

export const fetchSitePage = createServerFn({ method: 'GET' }).handler(async (): Promise<SitePageData> => {
  const { school } = await requireAdmin()
  const [course] = await db
    .select({ title: courses.title, priceAmount: courses.priceAmount, currency: courses.currency })
    .from(courses)
    .where(eq(courses.status, 'published'))
    .orderBy(asc(courses.position), asc(courses.createdAt))
    .limit(1)
  return {
    school: {
      name: school.name,
      tagline: school.tagline,
      description: school.description,
      brandColor: school.brandColor,
      logoPath: school.logoPath,
      logoUrl: imageUrl(school.logoPath),
      url: siteUrl('/'),
      host: siteHost(),
    },
    features: { storage: features.storage },
    previewCourse: course ?? null,
  }
})

const HEX = /^#[0-9a-fA-F]{6}$/

const brandingInput = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters.').max(80, 'Use 80 characters or fewer.'),
  tagline: z.string().trim().max(140, 'Use 140 characters or fewer.'),
  description: z.string().trim().max(2000, 'Use 2,000 characters or fewer.'),
  brandColor: z.string().trim().regex(HEX, 'Use a hex colour such as #3F37C9.'),
  /**
   * '' removes the logo, null keeps it. Uploading sets the logo itself
   * (confirmUploadFn), so a path is only accepted if it is the current one.
   */
  logoPath: z.string().max(500).nullable(),
})

export type BrandingErrors = Partial<Record<keyof z.infer<typeof brandingInput>, string>>

export const updateBranding = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input as z.input<typeof brandingInput>)
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; errors: BrandingErrors }> => {
    const { school } = await requireAdmin()
    const parsed = brandingInput.safeParse(data)
    if (!parsed.success) {
      const errors: BrandingErrors = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof BrandingErrors
        errors[key] ??= issue.message
      }
      return { ok: false, errors }
    }
    const v = parsed.data
    let logoPath = school.logoPath
    if (v.logoPath === '') logoPath = null
    else if (v.logoPath !== null) {
      // Only uploads checked by confirmUpload become the logo; never a path from the client.
      if (v.logoPath !== school.logoPath) {
        return { ok: false, errors: { logoPath: 'That logo upload is not valid. Upload it again.' } }
      }
    }
    await db
      .update(schoolTable)
      .set({
        name: v.name,
        tagline: v.tagline || null,
        description: v.description || null,
        brandColor: v.brandColor.toUpperCase(),
        logoPath,
      })
      .where(eq(schoolTable.id, SCHOOL_ID))
    // The storefront reads the school through a short cache.
    invalidateSchoolCache()
    if (school.logoPath && logoPath !== school.logoPath && features.storage) {
      await deleteObject(school.logoPath).catch((error: unknown) => {
        console.error('[platform] old logo not deleted', error)
      })
    }
    if (v.name !== school.name || v.brandColor.toUpperCase() !== school.brandColor.toUpperCase()) {
      await logActivity(db, {
        type: 'school.branding_updated',
        title: 'Branding updated',
        detail: v.name,
      })
    }
    return { ok: true }
  })
