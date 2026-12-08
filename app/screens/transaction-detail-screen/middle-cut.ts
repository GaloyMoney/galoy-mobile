/**
 * Android draws bold text slightly wider than it measures it (about 2%), so a value its
 * native ellipsis cuts to exactly the width of its box spills over and loses a glyph at
 * the edge: an invoice reads "nbcrt…". The middle is cut here instead, to what fits with
 * room to spare, and the native ellipsis is left as the fallback for a value that still
 * doesn't fit.
 *
 * A glyph is counted as 0.6 of the font size: Source Sans Bold averages about 0.55 over
 * hex and bech32, and the rest is that room.
 */
const GLYPH_WIDTH_EM = 0.6
const ELLIPSIS = "…"

export const middleCutToFit = ({
  value,
  width,
  fontSize,
}: {
  value: string
  width: number
  fontSize: number
}): string => {
  if (width <= 0) return value
  const capacity = Math.floor(width / (fontSize * GLYPH_WIDTH_EM))
  if (value.length <= capacity) return value
  const kept = Math.max(capacity - ELLIPSIS.length, 2)
  const left = Math.ceil(kept / 2)
  const right = kept - left
  return value.slice(0, left) + ELLIPSIS + value.slice(value.length - right)
}
