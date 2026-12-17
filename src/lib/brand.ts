import type { CSSProperties } from 'react'

const HEX = /^#[0-9a-fA-F]{6}$/

const INK = '#16181D'
const WHITE = '#FFFFFF'

export function isHexColour(value: string): boolean {
  return HEX.test(value)
}

/** Relative luminance of a #rrggbb colour (WCAG). */
export function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

/** White or ink, whichever reads better on the colour. */
function contrastOn(hex: string): typeof WHITE | typeof INK {
  const l = luminance(hex)
  const onWhite = 1.05 / (l + 0.05)
  const onInk = (l + 0.05) / (luminance(INK) + 0.05)

  return onWhite >= onInk ? WHITE : INK
}

/**
 * CSS variables that re-theme every `brand` utility inside an element:
 * `<div style={brandVars(school.brandColor)}>`.
 */
export function brandVars(color: string | null | undefined): CSSProperties {
  const brand = color && isHexColour(color) ? color : INK

  return {
    '--brand': brand,
    '--brand-hover': `color-mix(in oklab, ${brand} 82%, black)`,
    '--brand-contrast': contrastOn(brand),
    '--brand-tint': `color-mix(in oklab, ${brand} 10%, white)`,
  } as CSSProperties
}
