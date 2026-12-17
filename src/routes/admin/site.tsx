import { createFileRoute, useHydrated, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { Check } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import {
  BRAND_SWATCHES,
  MIN_BUTTON_CONTRAST,
  isHexColour,
  isUsableForWhiteText,
  normaliseHex,
  whiteContrast,
} from '#/components/platform/brand-contrast'
import { LogoUpload, type UploadedImage } from '#/components/platform/logo-upload'
import { Button, Field, Input, Notice, PageHeader, Textarea, buttonVariants } from '#/components/ui'
import { brandVars } from '#/lib/brand'
import { cn } from 'cn'
import { formatMoney } from '#/lib/money'
import { fetchSitePage, updateBranding, type BrandingErrors, type SitePageData } from '#/server/platform/site'

export const Route = createFileRoute('/admin/site')({
  loader: () => fetchSitePage(),
  head: () => ({ meta: [{ title: 'Site · Hopwise' }] }),
  component: SitePage,
})

const FORM_ID = 'site-form'

function SitePage() {
  const data = Route.useLoaderData()
  const router = useRouter()
  const hydrated = useHydrated()
  const saveBranding = useServerFn(updateBranding)

  const [name, setName] = useState(data.school.name)
  const [tagline, setTagline] = useState(data.school.tagline ?? '')
  const [description, setDescription] = useState(data.school.description ?? '')
  const [brandColor, setBrandColor] = useState(data.school.brandColor.toUpperCase())
  const [logo, setLogo] = useState<{ path: string | null; url: string | null; changed: boolean }>({
    path: data.school.logoPath,
    url: data.school.logoUrl,
    changed: false,
  })
  const [errors, setErrors] = useState<BrandingErrors & { form?: string }>({})
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  // Loader data changes after a save.
  useEffect(() => {
    setName(data.school.name)
    setTagline(data.school.tagline ?? '')
    setDescription(data.school.description ?? '')
    setBrandColor(data.school.brandColor.toUpperCase())
    setLogo({ path: data.school.logoPath, url: data.school.logoUrl, changed: false })
  }, [data.school])

  const dirty =
    name !== data.school.name ||
    tagline !== (data.school.tagline ?? '') ||
    description !== (data.school.description ?? '') ||
    brandColor !== data.school.brandColor.toUpperCase() ||
    logo.changed

  useEffect(() => {
    if (dirty) setSaved(false)
  }, [dirty])

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setErrors({})
    try {
      const result = await saveBranding({
        data: {
          name,
          tagline,
          description,
          brandColor,
          logoPath: logo.changed ? (logo.path ?? '') : null,
        },
      })
      if (!result.ok) {
        setErrors(result.errors)
        return
      }
      await router.invalidate()
      setSaved(true)
    } catch {
      setErrors({ form: 'We could not save your changes. Try again.' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Site"
        description={`Your storefront at ${data.school.host}.`}
        actions={
          <>
            <a href={data.school.url} className={buttonVariants({ variant: 'secondary' })}>
              View site
            </a>
            <Button type="submit" form={FORM_ID} loading={saving} disabled={!hydrated || !dirty}>
              Save changes
            </Button>
          </>
        }
      />

      {saved ? (
        <Notice tone="success" title="Changes saved">
          Your storefront shows them now.
        </Notice>
      ) : null}
      {errors.form ? (
        <Notice tone="danger" urgent>
          {errors.form}
        </Notice>
      ) : null}

      {/* The save button sits in the page header, so the fields join this form by id. */}
      <form id={FORM_ID} onSubmit={(e) => void onSubmit(e)} noValidate className="contents" />

      <div className="flex flex-wrap items-start gap-6">
        <section
          aria-labelledby="branding-heading"
          className="flex min-w-0 flex-[1_1_340px] flex-col gap-[18px] rounded-lg border border-line bg-white p-5"
        >
          <h2 id="branding-heading" className="m-0 text-lg font-semibold">
            Branding
          </h2>
          <Field label="School name" error={errors.name}>
            <Input
              form={FORM_ID}
              name="name"
              autoComplete="organization"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Tagline" hint="One line under your name on the storefront." error={errors.tagline}>
            <Input
              form={FORM_ID}
              name="tagline"
              maxLength={140}
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
            />
          </Field>
          <Field label="Description" hint="A short paragraph about your school." error={errors.description}>
            <Textarea
              form={FORM_ID}
              name="description"
              rows={4}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <LogoUpload
            previewUrl={logo.url}
            brandColor={brandColor}
            error={errors.logoPath}
            // confirmUploadFn stores the checked logo on the school straight away.
            onUploaded={(img: UploadedImage) => setLogo({ path: img.path, url: img.url || null, changed: false })}
            onRemove={logo.path ? () => setLogo({ path: null, url: null, changed: true }) : null}
          />
          <BrandColourPicker value={brandColor} onChange={setBrandColor} error={errors.brandColor} />
          <BrandPreview
            name={name || data.school.name}
            color={brandColor}
            logoUrl={logo.url}
            course={data.previewCourse}
            tagline={tagline}
          />
        </section>
      </div>
    </>
  )
}

function BrandColourPicker({
  value,
  onChange,
  error,
}: {
  value: string
  onChange: (hex: string) => void
  error?: string
}) {
  const [custom, setCustom] = useState(value)
  const [customError, setCustomError] = useState<string | null>(null)
  useEffect(() => setCustom(value), [value])

  const usable = isUsableForWhiteText(value)
  const ratio = whiteContrast(value)

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium" id="brand-colour-label">
        Brand colour
      </span>
      <div role="group" aria-labelledby="brand-colour-label" className="flex flex-wrap gap-2.5">
        {BRAND_SWATCHES.map((hex) => {
          const selected = value === hex
          return (
            <button
              key={hex}
              type="button"
              aria-label={`Brand colour ${hex}`}
              aria-pressed={selected}
              onClick={() => onChange(hex)}
              className={cn(
                'flex size-11 items-center justify-center rounded-md',
                selected ? 'border-[3px] border-ink' : 'border border-line-strong',
              )}
              style={{ background: hex }}
            >
              {selected ? <Check className="size-4 text-white" aria-hidden="true" /> : null}
            </button>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <label htmlFor="brand-hex" className="text-[13px] text-muted-foreground">
          Custom
        </label>
        <input
          type="color"
          aria-label="Pick a custom colour"
          value={isHexColour(value) ? value.toLowerCase() : '#3f37c9'}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-11 w-11 shrink-0 cursor-pointer rounded-md border border-line-strong bg-white p-1"
        />
        <Input
          id="brand-hex"
          form={FORM_ID}
          value={custom}
          maxLength={7}
          spellCheck={false}
          autoCapitalize="none"
          aria-invalid={customError || error ? true : undefined}
          aria-describedby="brand-hex-msg"
          className="w-32 font-mono uppercase"
          onChange={(e) => {
            setCustom(e.target.value)
            const hex = normaliseHex(e.target.value)
            if (hex) {
              setCustomError(null)
              onChange(hex)
            }
          }}
          onBlur={() => {
            const hex = normaliseHex(custom)
            if (hex) {
              setCustomError(null)
              onChange(hex)
            } else {
              setCustomError('Use a hex colour such as #3F37C9.')
            }
          }}
        />
      </div>
      <span id="brand-hex-msg">
        {customError || error ? (
          <span className="text-[13px] font-medium text-danger">{customError ?? error}</span>
        ) : null}
      </span>
      {!usable ? (
        <Notice tone="warning" title="Too light for white button text">
          White text on {value} has a contrast of {ratio.toFixed(1)}:1; buttons need at least {MIN_BUTTON_CONTRAST}:1 to
          be easy to read. Your site will use dark text on buttons instead. Pick a darker shade to keep white text.
        </Notice>
      ) : null}
    </div>
  )
}

function BrandPreview({
  name,
  color,
  logoUrl,
  course,
  tagline,
}: {
  name: string
  color: string
  logoUrl: string | null
  course: SitePageData['previewCourse']
  tagline: string
}) {
  return (
    <figure className="m-0 overflow-hidden rounded-cta border border-line" style={brandVars(color)}>
      <figcaption className="sr-only">Preview of your storefront</figcaption>
      <div className="flex items-center gap-2 border-b border-line-soft px-3.5 py-2.5">
        {logoUrl ? (
          <img src={logoUrl} alt="" className="size-[18px] rounded-[5px] object-contain" />
        ) : (
          <span aria-hidden="true" className="block size-[18px] rounded-[5px] bg-brand" />
        )}
        <span className="truncate font-display font-bold">{name}</span>
      </div>
      <div className="flex flex-col gap-2.5 px-3.5 py-4">
        <span className="font-display text-xl font-bold">{course ? course.title : tagline || 'Your courses'}</span>
        <span className="inline-flex self-start rounded-sm bg-brand px-3.5 py-2 text-sm font-semibold text-brand-contrast">
          {course
            ? course.priceAmount > 0
              ? `Buy for ${formatMoney(course.priceAmount, course.currency)}`
              : 'Start for free'
            : 'View courses'}
        </span>
      </div>
    </figure>
  )
}
