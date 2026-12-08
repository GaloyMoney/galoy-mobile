import React, { useMemo } from "react"
import { Platform, Text as RNText, TextStyle, View } from "react-native"

import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { fonts } from "@app/rne-theme/fonts"
import { MAX_FONT_SIZE_MULTIPLIER } from "@app/rne-theme/text-scaling"
import {
  MarkdownBlock,
  MarkdownHeadingLevel,
  MarkdownSpan,
  parseMarkdown,
} from "@app/utils/markdown"

type MarkdownProps = {
  children: string
  testID?: string
}

/** One blank line of body text between blocks. */
const BLOCK_GAP = 24
const ITEM_GAP = 8
const BULLET_WIDTH = 20
const DIGIT_WIDTH = 10

const HEADING_TYPE: Record<MarkdownHeadingLevel, "h2" | "p1" | "p2"> = {
  1: "h2",
  2: "p1",
  3: "p2",
}

/**
 * Draws Markdown in the app's own text styles: headings bold in h2, p1 and p2, body text
 * in p2, lists with a hanging indent and quotes behind an accent bar. Links show their
 * text only, and anything unsupported shows as written (see `parseMarkdown`).
 */
export const Markdown: React.FC<MarkdownProps> = ({ children, testID }) => {
  const blocks = useMemo(() => parseMarkdown(children), [children])

  return <Blocks blocks={blocks} gap={BLOCK_GAP} listDepth={0} testID={testID} />
}

type BlocksProps = {
  blocks: MarkdownBlock[]
  gap: number
  listDepth: number
  color?: string
  testID?: string
}

const Blocks: React.FC<BlocksProps> = ({ blocks, gap, listDepth, color, testID }) => (
  <View style={{ gap }} testID={testID}>
    {blocks.map((block, index) => (
      <Block key={index} block={block} listDepth={listDepth} color={color} />
    ))}
  </View>
)

type BlockProps = {
  block: MarkdownBlock
  listDepth: number
  color?: string
}

const Block: React.FC<BlockProps> = ({ block, listDepth, color }) => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()

  switch (block.type) {
    case "heading":
      return (
        <Text
          type={HEADING_TYPE[block.level]}
          bold
          color={color}
          accessibilityRole="header"
        >
          <Spans spans={block.spans} bold />
        </Text>
      )

    case "paragraph":
      return (
        <Text type="p2" color={color}>
          <Spans spans={block.spans} />
        </Text>
      )

    case "quote":
      return (
        <View style={styles.quote}>
          <View style={styles.quoteBar} />
          <View style={styles.fill}>
            <Blocks
              blocks={block.blocks}
              gap={BLOCK_GAP}
              listDepth={listDepth}
              color={colors.textSecondary}
            />
          </View>
        </View>
      )

    case "list": {
      const last = block.start + block.items.length - 1
      const markerWidth = block.ordered
        ? DIGIT_WIDTH * (String(last).length + 1)
        : BULLET_WIDTH

      return (
        <View style={{ gap: ITEM_GAP }}>
          {block.items.map((item, index) => (
            <View key={index} style={styles.item}>
              {block.ordered ? (
                <Text type="p2" color={color} style={{ width: markerWidth }}>
                  {`${block.start + index}.`}
                </Text>
              ) : (
                <Text
                  type="p2"
                  color={color}
                  style={{ width: markerWidth }}
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                >
                  {listDepth === 0 ? "•" : "◦"}
                </Text>
              )}
              <View style={styles.fill}>
                <Blocks
                  blocks={item}
                  gap={ITEM_GAP}
                  listDepth={listDepth + 1}
                  color={color}
                />
              </View>
            </View>
          ))}
        </View>
      )
    }
  }
}

type SpansProps = {
  spans: MarkdownSpan[]
  bold?: boolean
}

/** Inline text takes its size and colour from the block around it and only names a face. */
const Spans: React.FC<SpansProps> = ({ spans, bold = false }) => (
  <>
    {spans.map((span, index) => {
      const face = faceFor(span.bold || bold, span.italic)
      if (!face || (bold && !span.italic)) return span.text
      return (
        <RNText key={index} style={face} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
          {span.text}
        </RNText>
      )
    })}
  </>
)

/**
 * The face is named, never weighted (see `fonts`): Android loads it by file name and must
 * carry no style, and iOS takes the weight from the name but needs the italic style.
 */
const faceFor = (bold: boolean, italic: boolean): TextStyle | null => {
  if (!bold && !italic) return null
  if (!italic) return { fontFamily: fonts.bold }
  return {
    fontFamily: bold ? fonts.boldItalic : fonts.italic,
    ...(Platform.OS === "ios" ? { fontStyle: "italic" } : {}),
  }
}

const useStyles = makeStyles(({ colors }) => ({
  quote: {
    flexDirection: "row",
    gap: 12,
  },
  quoteBar: {
    width: 3,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  item: {
    flexDirection: "row",
  },
  fill: {
    flex: 1,
  },
}))
