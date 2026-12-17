import { isHexColour, luminance } from '#/lib/brand'

export { isHexColour }

/** WCAG AA for normal text: below this, white text on a brand button is hard to read. */
export const MIN_BUTTON_CONTRAST = 4.5

export const BRAND_SWATCHES = ['#C2007F', '#3F37C9', '#0F766E', '#C2410C', '#16181D'] as const

/** `3f37c9`, `#3F37C9`, `#abc` -> `#3F37C9` style, or null. */
export function normaliseHex(value: string): string | null {
  let v = value.trim()
  if (!v.startsWith('#')) v = `#${v}`
  if (/^#[0-9a-fA-F]{3}$/.test(v)) {
    v = `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`
  }

  return isHexColour(v) ? v.toUpperCase() : null
}

/** WCAG contrast ratio of white text on the colour (1 to 21). */
export function whiteContrast(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05)
}

export function isUsableForWhiteText(hex: string): boolean {
  return whiteContrast(hex) >= MIN_BUTTON_CONTRAST
}
