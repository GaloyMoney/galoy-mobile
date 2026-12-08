/**
 * A small Markdown parser for long-form text the app draws in its own styles.
 *
 * Supported: `#`, `##` and `###` headings (deeper ones read as `###`), paragraphs,
 * bulleted and numbered lists nested once, `>` quotes, bold and italic. A link keeps
 * only its text. Everything else (images, code, tables, HTML, rules) stays as the
 * literal text it was written as, so nothing is ever hidden or rendered as markup.
 */

export type MarkdownSpan = {
  text: string
  bold: boolean
  italic: boolean
}

export type MarkdownHeadingLevel = 1 | 2 | 3

export type MarkdownBlock =
  | { type: "heading"; level: MarkdownHeadingLevel; spans: MarkdownSpan[] }
  | { type: "paragraph"; spans: MarkdownSpan[] }
  | { type: "list"; ordered: boolean; start: number; items: MarkdownBlock[][] }
  | { type: "quote"; blocks: MarkdownBlock[] }

const MAX_LIST_DEPTH = 2

export const parseMarkdown = (source: string): MarkdownBlock[] => {
  const lines = source.replace(/\r\n?/g, "\n").split("\n").map(expandLeadingTabs)
  return parseBlocks(lines, 0)
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/
const QUOTE = /^ {0,3}> ?(.*)$/
const LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])(?:( +)(.*))?$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

type ListMarker = {
  indent: number
  ordered: boolean
  start: number
  contentIndent: number
  content: string
}

type Parsed<T> = { value: T; next: number }

const isBlank = (line: string) => line.trim() === ""

const indentOf = (line: string) => line.length - line.trimStart().length

const expandLeadingTabs = (line: string) => {
  const leading = line.match(/^[ \t]+/)?.[0]
  if (!leading || !leading.includes("\t")) return line
  const width = [...leading].reduce(
    (total, char) => (char === "\t" ? total + 4 - (total % 4) : total + 1),
    0,
  )
  return " ".repeat(width) + line.slice(leading.length)
}

/** The index of the first non-blank line at or after `from`, or `lines.length`. */
const nextFilled = (lines: string[], from: number) => {
  let index = from
  while (index < lines.length && isBlank(lines[index])) index += 1
  return index
}

const parseListMarker = (line: string): ListMarker | null => {
  const match = line.match(LIST_ITEM)
  if (!match) return null
  const [, indent, marker, spaces = "", content = ""] = match
  const ordered = /\d/.test(marker)
  // Five or more spaces after the marker mean the text itself is indented: count one.
  const wide = spaces.length > 4
  const gap = spaces.length === 0 || wide ? 1 : spaces.length
  return {
    indent: indent.length,
    ordered,
    start: ordered ? parseInt(marker, 10) : 1,
    contentIndent: indent.length + marker.length + gap,
    content: wide ? " ".repeat(spaces.length - 1) + content : content,
  }
}

/** Whether a line ends the paragraph above it. A numbered line only does from 1, so a
 *  sentence wrapped onto "2024. was a good year" stays in its paragraph. */
const startsBlock = (line: string) => {
  const marker = parseListMarker(line)
  return (
    HEADING.test(line) ||
    QUOTE.test(line) ||
    FENCE.test(line) ||
    Boolean(marker?.content.trim() && (!marker.ordered || marker.start === 1))
  )
}

const parseBlocks = (lines: string[], listDepth: number): MarkdownBlock[] => {
  const blocks: MarkdownBlock[] = []
  let index = nextFilled(lines, 0)

  while (index < lines.length) {
    const { value, next } = parseBlock(lines, index, listDepth)
    blocks.push(value)
    index = nextFilled(lines, next)
  }

  return blocks
}

const parseBlock = (
  lines: string[],
  from: number,
  listDepth: number,
): Parsed<MarkdownBlock> => {
  const line = lines[from]

  const heading = line.match(HEADING)
  if (heading) {
    const level = Math.min(heading[1].length, 3) as MarkdownHeadingLevel
    const text = (heading[2] ?? "").replace(/(^|[ \t]+)#+[ \t]*$/, "").trim()
    return { value: { type: "heading", level, spans: parseInline(text) }, next: from + 1 }
  }

  const fence = line.match(FENCE)?.[1]
  if (fence) return parseFence(lines, from, fence)

  if (QUOTE.test(line)) return parseQuote(lines, from, listDepth)

  if (parseListMarker(line)) return parseList(lines, from, listDepth)

  return parseParagraph(lines, from)
}

/** Code is not drawn as code: the fenced lines stay as written, breaks included. */
const parseFence = (
  lines: string[],
  from: number,
  fence: string,
): Parsed<MarkdownBlock> => {
  let end = from + 1
  while (end < lines.length && !lines[end].trim().startsWith(fence)) end += 1
  const last = Math.min(end, lines.length - 1)
  return {
    value: literalParagraph(lines.slice(from, last + 1).join("\n")),
    next: last + 1,
  }
}

const parseQuote = (
  lines: string[],
  from: number,
  listDepth: number,
): Parsed<MarkdownBlock> => {
  const inner: string[] = []
  let index = from

  while (index < lines.length) {
    const line = lines[index]
    const quoted = line.match(QUOTE)
    // A lazy line, with no `>`, carries on the quote's paragraph.
    const lazy =
      !quoted &&
      !isBlank(line) &&
      !startsBlock(line) &&
      !isBlank(inner[inner.length - 1] ?? "")
    if (!quoted && !lazy) break
    inner.push(quoted ? quoted[1] : line)
    index += 1
  }

  return { value: { type: "quote", blocks: parseBlocks(inner, listDepth) }, next: index }
}

const parseParagraph = (lines: string[], from: number): Parsed<MarkdownBlock> => {
  let end = from + 1
  while (end < lines.length && !isBlank(lines[end]) && !startsBlock(lines[end])) end += 1
  return {
    value: {
      type: "paragraph",
      spans: parseInline(joinParagraph(lines.slice(from, end))),
    },
    next: end,
  }
}

const parseList = (
  lines: string[],
  from: number,
  listDepth: number,
): Parsed<MarkdownBlock> => {
  const first = parseListMarker(lines[from]) as ListMarker
  const items: MarkdownBlock[][] = []
  let marker: ListMarker | null = first
  let index = from

  while (marker && marker.ordered === first.ordered) {
    const item = parseListItem(lines, index, marker)
    items.push(parseBlocks(item.value, listDepth + 1))
    index = item.next

    const following = nextFilled(lines, index)
    marker = following < lines.length ? parseListMarker(lines[following]) : null
    if (marker) index = following
  }

  const nested = listDepth + 1 >= MAX_LIST_DEPTH
  return {
    value: {
      type: "list",
      ordered: first.ordered,
      start: first.start,
      items: nested ? items.flatMap(flattenNestedLists) : items,
    },
    next: index,
  }
}

/** The item's own lines, with its indent taken off, from its marker line on. */
const parseListItem = (
  lines: string[],
  from: number,
  marker: ListMarker,
): Parsed<string[]> => {
  const itemLines = [marker.content]
  let index = from + 1

  while (index < lines.length) {
    const line = lines[index]

    if (isBlank(line)) {
      // A blank line stays in the item only when the item carries on after it.
      const following = nextFilled(lines, index)
      if (
        following === lines.length ||
        indentOf(lines[following]) < marker.contentIndent
      ) {
        break
      }
      itemLines.push(...lines.slice(index, following).map(() => ""))
      index = following
    } else if (indentOf(line) >= marker.contentIndent) {
      itemLines.push(line.slice(marker.contentIndent))
      index += 1
    } else if (
      !startsBlock(line) &&
      !parseListMarker(line) &&
      !isBlank(itemLines[itemLines.length - 1])
    ) {
      // A lazy line carries on the item's paragraph.
      itemLines.push(line.trim())
      index += 1
    } else {
      break
    }
  }

  return { value: itemLines, next: index }
}

/** A list nested deeper than once gives its items to the list that holds it. */
const flattenNestedLists = (item: MarkdownBlock[]): MarkdownBlock[][] => {
  const own = item.filter((block) => block.type !== "list")
  const nested = item.flatMap((block) => (block.type === "list" ? block.items : []))
  return [own, ...nested.flatMap(flattenNestedLists)].filter(
    (blocks) => blocks.length > 0,
  )
}

/** Soft line breaks join with a space; two trailing spaces or a backslash keep the break. */
const joinParagraph = (lines: string[]) =>
  lines
    .map((line, index) => {
      const text = line.trimStart()
      if (index === lines.length - 1) return text.trimEnd()
      if (/ {2,}$/.test(text)) return `${text.trimEnd()}\n`
      if (/(^|[^\\])(\\\\)*\\$/.test(text)) return `${text.slice(0, -1)}\n`
      return `${text.trimEnd()} `
    })
    .join("")

const literalParagraph = (text: string): MarkdownBlock => ({
  type: "paragraph",
  spans: [{ text, bold: false, italic: false }],
})

// ---------------------------------------------------------------------------
// Inline: bold, italic, link text, escapes
// ---------------------------------------------------------------------------

const PUNCTUATION = /[!-/:-@[-`{-~]/
const WHITESPACE = /\s/

type Delimiter = {
  kind: "delimiter"
  char: string
  length: number
  canOpen: boolean
  canClose: boolean
  opens: number[]
  closes: number[]
}

type Token =
  | { kind: "text"; text: string }
  | { kind: "group"; spans: MarkdownSpan[] }
  | Delimiter

const BOLD = 2
const ITALIC = 1
const MAX_LABEL_LENGTH = 999

export const parseInline = (text: string): MarkdownSpan[] => {
  const tokens = tokenize(text)
  matchDelimiters(tokens)
  return toSpans(tokens)
}

const tokenize = (text: string): Token[] => {
  const tokens: Token[] = []
  let plain = ""
  let index = 0

  const flush = () => {
    if (plain) tokens.push({ kind: "text", text: plain })
    plain = ""
  }

  while (index < text.length) {
    const char = text[index]
    const linkEnd = char === "[" ? findLinkEnd(text, index) : null

    if (char === "\\" && PUNCTUATION.test(text[index + 1] ?? "")) {
      plain += text[index + 1]
      index += 2
    } else if (char === "!" && text[index + 1] === "[") {
      // Images are not drawn: keep `![alt](url)` as written.
      const end = findLinkEnd(text, index + 1) ?? index + 2
      plain += text.slice(index, end)
      index = end
    } else if (char === "[" && linkEnd !== null) {
      // Links are not tappable: keep the label, drop the destination.
      flush()
      tokens.push({
        kind: "group",
        spans: parseInline(text.slice(index + 1, labelEnd(text, index))),
      })
      index = linkEnd
    } else if (char === "*" || char === "_") {
      const token = delimiter(text, index)
      flush()
      tokens.push(token)
      index += token.length
    } else {
      plain += char
      index += 1
    }
  }

  flush()
  return tokens
}

/**
 * The index of the `]` that closes the `[` at `start`, or -1. A label is at most
 * `MAX_LABEL_LENGTH` long, as in CommonMark, so text full of `[` stays linear.
 */
const labelEnd = (text: string, start: number) => {
  const limit = Math.min(text.length, start + MAX_LABEL_LENGTH + 2)
  let depth = 0
  let index = start
  while (index < limit) {
    const char = text[index]
    if (char === "[") depth += 1
    if (char === "]") depth -= 1
    if (depth === 0) return index
    index += char === "\\" ? 2 : 1
  }
  return -1
}

/** For `[label](destination)` at `start`, the index just after the closing `)`. */
const findLinkEnd = (text: string, start: number): number | null => {
  const close = labelEnd(text, start)
  if (close === -1 || text[close + 1] !== "(") return null
  let depth = 0
  let index = close + 1
  while (index < text.length && text[index] !== "\n") {
    const char = text[index]
    if (char === "(") depth += 1
    if (char === ")") depth -= 1
    if (depth === 0) return index + 1
    index += char === "\\" ? 2 : 1
  }
  return null
}

const delimiter = (text: string, at: number): Delimiter => {
  const char = text[at]
  let length = 1
  while (text[at + length] === char) length += 1

  const before = text[at - 1] ?? " "
  const after = text[at + length] ?? " "
  const beforeSpace = WHITESPACE.test(before)
  const afterSpace = WHITESPACE.test(after)
  const beforePunct = PUNCTUATION.test(before)
  const afterPunct = PUNCTUATION.test(after)

  const leftFlanking = !afterSpace && (!afterPunct || beforeSpace || beforePunct)
  const rightFlanking = !beforeSpace && (!beforePunct || afterSpace || afterPunct)

  // `_` inside a word (snake_case) never opens or closes.
  const star = char === "*"
  const canOpen = star ? leftFlanking : leftFlanking && (!rightFlanking || beforePunct)
  const canClose = star ? rightFlanking : rightFlanking && (!leftFlanking || afterPunct)

  return { kind: "delimiter", char, length, canOpen, canClose, opens: [], closes: [] }
}

/** Pairs `*` and `_` runs the way CommonMark does, minus its rule of three. */
const matchDelimiters = (tokens: Token[]) => {
  const openers: Delimiter[] = []

  tokens.forEach((token) => {
    if (token.kind !== "delimiter") return
    if (token.canClose) closeOpeners(openers, token)
    if (token.canOpen && token.length > 0) openers.push(token)
  })
}

const closeOpeners = (openers: Delimiter[], closer: Delimiter) => {
  let index = openers.length - 1

  while (closer.length > 0 && index >= 0) {
    const opener = openers[index]
    if (opener.char === closer.char) {
      const used = opener.length >= 2 && closer.length >= 2 ? BOLD : ITALIC
      opener.length -= used
      closer.length -= used
      opener.opens.push(used)
      closer.closes.push(used)
      // Openers inside this pair can no longer close anything outside it.
      openers.splice(opener.length === 0 ? index : index + 1)
      // What is left of the opener (`***` closed by `**`) can still pair with the closer.
      if (opener.length === 0) index -= 1
    } else {
      index -= 1
    }
  }
}

const toSpans = (tokens: Token[]): MarkdownSpan[] => {
  const spans: MarkdownSpan[] = []
  const depth = { bold: 0, italic: 0 }

  const push = (text: string, style: { bold?: boolean; italic?: boolean } = {}) => {
    if (!text) return
    const bold = depth.bold > 0 || Boolean(style.bold)
    const italic = depth.italic > 0 || Boolean(style.italic)
    const last = spans[spans.length - 1]
    if (last && last.bold === bold && last.italic === italic) {
      last.text += text
    } else {
      spans.push({ text, bold, italic })
    }
  }

  const apply = (used: number, step: number) => {
    if (used === BOLD) depth.bold += step
    else depth.italic += step
  }

  tokens.forEach((token) => {
    if (token.kind === "text") push(token.text)
    if (token.kind === "group") token.spans.forEach((span) => push(span.text, span))
    if (token.kind === "delimiter") {
      token.closes.forEach((used) => apply(used, -1))
      push(token.char.repeat(token.length))
      token.opens.forEach((used) => apply(used, 1))
    }
  })

  return spans
}
