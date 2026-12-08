import { it } from "@jest/globals"

import { MarkdownSpan, parseInline, parseMarkdown } from "@app/utils/markdown"

const plain = (text: string): MarkdownSpan => ({ text, bold: false, italic: false })
const bold = (text: string): MarkdownSpan => ({ text, bold: true, italic: false })
const italic = (text: string): MarkdownSpan => ({ text, bold: false, italic: true })
const boldItalic = (text: string): MarkdownSpan => ({ text, bold: true, italic: true })

const paragraph = (...spans: MarkdownSpan[]) => ({ type: "paragraph", spans })

describe("parseMarkdown", () => {
  describe("headings", () => {
    it.each([
      ["# Title", 1],
      ["## Title", 2],
      ["### Title", 3],
      ["#### Title", 3],
      ["###### Title", 3],
    ])("%s is a level %i heading", (source, level) => {
      expect(parseMarkdown(source)).toEqual([
        { type: "heading", level, spans: [plain("Title")] },
      ])
    })

    it("drops closing hashes", () => {
      expect(parseMarkdown("## Title ##")).toEqual([
        { type: "heading", level: 2, spans: [plain("Title")] },
      ])
    })

    it("keeps a hash inside the text", () => {
      expect(parseMarkdown("# C# tips")).toEqual([
        { type: "heading", level: 1, spans: [plain("C# tips")] },
      ])
    })

    it("needs a space after the hashes", () => {
      expect(parseMarkdown("#hashtag")).toEqual([paragraph(plain("#hashtag"))])
    })

    it("seven hashes are text", () => {
      expect(parseMarkdown("####### Title")).toEqual([paragraph(plain("####### Title"))])
    })

    it("keeps bold and italic inside", () => {
      expect(parseMarkdown("# A *new* fee")).toEqual([
        { type: "heading", level: 1, spans: [plain("A "), italic("new"), plain(" fee")] },
      ])
    })
  })

  describe("paragraphs", () => {
    it("splits on blank lines", () => {
      expect(parseMarkdown("One.\n\nTwo.")).toEqual([
        paragraph(plain("One.")),
        paragraph(plain("Two.")),
      ])
    })

    it("joins wrapped lines with a space", () => {
      expect(parseMarkdown("One\ntwo")).toEqual([paragraph(plain("One two"))])
    })

    it("keeps a break after two trailing spaces or a backslash", () => {
      expect(parseMarkdown("One  \ntwo\\\nthree")).toEqual([
        paragraph(plain("One\ntwo\nthree")),
      ])
    })

    it("accepts Windows line endings", () => {
      expect(parseMarkdown("One\r\n\r\nTwo")).toEqual([
        paragraph(plain("One")),
        paragraph(plain("Two")),
      ])
    })

    it("returns nothing for empty text", () => {
      expect(parseMarkdown("")).toEqual([])
      expect(parseMarkdown("  \n\n ")).toEqual([])
    })

    it("a heading ends a paragraph without a blank line", () => {
      expect(parseMarkdown("Intro\n## Next")).toEqual([
        paragraph(plain("Intro")),
        { type: "heading", level: 2, spans: [plain("Next")] },
      ])
    })

    it("a number other than 1 does not start a list inside a paragraph", () => {
      expect(parseMarkdown("We grew in\n2024. Thank you")).toEqual([
        paragraph(plain("We grew in 2024. Thank you")),
      ])
    })
  })

  describe("lists", () => {
    it("reads - * and + as bullets", () => {
      expect(parseMarkdown("- one\n* two\n+ three")).toEqual([
        {
          type: "list",
          ordered: false,
          start: 1,
          items: [
            [paragraph(plain("one"))],
            [paragraph(plain("two"))],
            [paragraph(plain("three"))],
          ],
        },
      ])
    })

    it("reads numbered items and keeps the first number", () => {
      expect(parseMarkdown("3. three\n4) four")).toEqual([
        {
          type: "list",
          ordered: true,
          start: 3,
          items: [[paragraph(plain("three"))], [paragraph(plain("four"))]],
        },
      ])
    })

    it("a list starts right after a paragraph", () => {
      expect(parseMarkdown("You get:\n- one\n- two")).toEqual([
        paragraph(plain("You get:")),
        {
          type: "list",
          ordered: false,
          start: 1,
          items: [[paragraph(plain("one"))], [paragraph(plain("two"))]],
        },
      ])
    })

    it("a blank line between items keeps one list", () => {
      const [list] = parseMarkdown("- one\n\n- two")
      expect(list).toMatchObject({ type: "list", items: [[{}], [{}]] })
    })

    it("a bullet after numbers starts a new list", () => {
      expect(parseMarkdown("1. one\n- two").map((block) => block.type)).toEqual([
        "list",
        "list",
      ])
    })

    it("carries wrapped and indented lines in the item", () => {
      expect(parseMarkdown("- one\ncontinued\n  still one\n- two")).toEqual([
        {
          type: "list",
          ordered: false,
          start: 1,
          items: [
            [paragraph(plain("one continued still one"))],
            [paragraph(plain("two"))],
          ],
        },
      ])
    })

    it("keeps a second paragraph indented under an item", () => {
      const [list] = parseMarkdown("- one\n\n  more\n- two")
      expect(list).toMatchObject({
        items: [[paragraph(plain("one")), paragraph(plain("more"))], [{}]],
      })
    })

    it("nests one level", () => {
      expect(parseMarkdown("- one\n  - inner\n- two")).toEqual([
        {
          type: "list",
          ordered: false,
          start: 1,
          items: [
            [
              paragraph(plain("one")),
              {
                type: "list",
                ordered: false,
                start: 1,
                items: [[paragraph(plain("inner"))]],
              },
            ],
            [paragraph(plain("two"))],
          ],
        },
      ])
    })

    it("draws a deeper level as the nested one", () => {
      expect(parseMarkdown("- a\n  - b\n    - c\n      - d")).toEqual([
        {
          type: "list",
          ordered: false,
          start: 1,
          items: [
            [
              paragraph(plain("a")),
              {
                type: "list",
                ordered: false,
                start: 1,
                items: [
                  [paragraph(plain("b"))],
                  [paragraph(plain("c"))],
                  [paragraph(plain("d"))],
                ],
              },
            ],
          ],
        },
      ])
    })

    it("expands tabs in the indent", () => {
      const [list] = parseMarkdown("- one\n\t- inner")
      expect(list).toMatchObject({
        items: [[{}, { type: "list", items: [[paragraph(plain("inner"))]] }]],
      })
    })

    it("needs a space after the marker", () => {
      expect(parseMarkdown("-one\n1.5 BTC")).toEqual([paragraph(plain("-one 1.5 BTC"))])
    })
  })

  describe("quotes", () => {
    it("reads > lines as one quote", () => {
      expect(parseMarkdown("> One\n> two")).toEqual([
        { type: "quote", blocks: [paragraph(plain("One two"))] },
      ])
    })

    it("holds blocks of its own", () => {
      expect(parseMarkdown("> ## Note\n>\n> - one")).toEqual([
        {
          type: "quote",
          blocks: [
            { type: "heading", level: 2, spans: [plain("Note")] },
            {
              type: "list",
              ordered: false,
              start: 1,
              items: [[paragraph(plain("one"))]],
            },
          ],
        },
      ])
    })

    it("carries a lazy line on", () => {
      expect(parseMarkdown("> One\ntwo\n\nAfter")).toEqual([
        { type: "quote", blocks: [paragraph(plain("One two"))] },
        paragraph(plain("After")),
      ])
    })
  })

  describe("unsupported Markdown and HTML stay as text", () => {
    it("keeps a code fence as written, line breaks included", () => {
      expect(parseMarkdown("```\nlet a = *b*\n```\nAfter")).toEqual([
        paragraph(plain("```\nlet a = *b*\n```")),
        paragraph(plain("After")),
      ])
    })

    it("keeps an unclosed fence to the end", () => {
      expect(parseMarkdown("~~~\ncode")).toEqual([paragraph(plain("~~~\ncode"))])
    })

    it("never renders HTML", () => {
      expect(parseMarkdown('<b>hi</b> <img src="x" onerror="y">')).toEqual([
        paragraph(plain('<b>hi</b> <img src="x" onerror="y">')),
      ])
    })

    it("keeps tables and rules as text", () => {
      expect(parseMarkdown("| a | b |\n|---|---|\n\n---")).toEqual([
        paragraph(plain("| a | b | |---|---|")),
        paragraph(plain("---")),
      ])
    })
  })
})

describe("parseInline", () => {
  it.each([
    ["**bold**", [bold("bold")]],
    ["__bold__", [bold("bold")]],
    ["*italic*", [italic("italic")]],
    ["_italic_", [italic("italic")]],
    ["***both***", [boldItalic("both")]],
    ["**bold *and italic***", [bold("bold "), boldItalic("and italic")]],
    ["*italic **and bold***", [italic("italic "), boldItalic("and bold")]],
  ])("%s", (source, spans) => {
    expect(parseInline(source)).toEqual(spans)
  })

  it("mixes styles in a sentence", () => {
    expect(parseInline("Send **all** of it, *today*.")).toEqual([
      plain("Send "),
      bold("all"),
      plain(" of it, "),
      italic("today"),
      plain("."),
    ])
  })

  it("leaves an unclosed marker as text", () => {
    expect(parseInline("**not bold")).toEqual([plain("**not bold")])
    // As CommonMark: the closer pairs with the nearest opener, the first `*` stays text.
    expect(parseInline("*a **b*")).toEqual([plain("*a *"), italic("b")])
  })

  it("keeps a leftover marker outside the pair", () => {
    expect(parseInline("***a**")).toEqual([plain("*"), bold("a")])
    expect(parseInline("**a***")).toEqual([bold("a"), plain("*")])
  })

  it("does not style across spaces", () => {
    expect(parseInline("2 * 3 * 4")).toEqual([plain("2 * 3 * 4")])
    expect(parseInline("** a **")).toEqual([plain("** a **")])
  })

  it("leaves underscores inside words alone", () => {
    expect(parseInline("snake_case_name and _this_")).toEqual([
      plain("snake_case_name and "),
      italic("this"),
    ])
  })

  it("styles part of a word with stars", () => {
    expect(parseInline("un*frigging*believable")).toEqual([
      plain("un"),
      italic("frigging"),
      plain("believable"),
    ])
  })

  it("keeps escaped markers", () => {
    expect(parseInline("\\*not italic\\* and a \\\\")).toEqual([
      plain("*not italic* and a \\"),
    ])
  })

  it("keeps a backslash before a letter", () => {
    expect(parseInline("C:\\Users")).toEqual([plain("C:\\Users")])
  })

  describe("links", () => {
    it("keeps only the text", () => {
      expect(parseInline("Read [the terms](https://blink.sv/terms) first")).toEqual([
        plain("Read the terms first"),
      ])
    })

    it("keeps the text's style and the style around it", () => {
      expect(parseInline("**See [the *fees*](https://x.y)**")).toEqual([
        bold("See the "),
        boldItalic("fees"),
      ])
    })

    it("allows brackets and parentheses inside", () => {
      expect(parseInline("[a [b]](https://x.y/(c))")).toEqual([plain("a [b]")])
    })

    it("leaves a bracket with no destination as text", () => {
      expect(parseInline("[draft] (soon)")).toEqual([plain("[draft] (soon)")])
    })

    it("reads a label up to 999 characters, as CommonMark does", () => {
      const label = "a".repeat(999)

      expect(parseInline(`[${label}](u)`)).toEqual([plain(label)])
      expect(parseInline(`[${label}a](u)`)).toEqual([plain(`[${label}a](u)`)])
    })

    it("keeps an image as written", () => {
      expect(parseInline("![logo](https://x.y/logo.png)")).toEqual([
        plain("![logo](https://x.y/logo.png)"),
      ])
    })

    it("keeps autolinks and bare URLs as text", () => {
      expect(parseInline("<https://blink.sv> or https://blink.sv")).toEqual([
        plain("<https://blink.sv> or https://blink.sv"),
      ])
    })
  })
})
