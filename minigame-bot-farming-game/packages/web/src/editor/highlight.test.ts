import { describe, expect, it } from "vitest"
import { escapeHtml, highlight, tokenize } from "./highlight.ts"

const kinds = (source: string) => tokenize(source).map((token) => [token.type, token.value])

describe("tokenize", () => {
  it("round-trips the source exactly", () => {
    const source = `// h\nconst s = await see()\nif (s.ad?.closable) closeAd()\n`
    expect(
      tokenize(source)
        .map((token) => token.value)
        .join(""),
    ).toBe(source)
  })

  it("classifies keywords, identifiers, numbers and punctuation", () => {
    expect(kinds("const x = 42 + y")).toEqual([
      ["keyword", "const"],
      ["plain", " "],
      ["ident", "x"],
      ["plain", " "],
      ["punct", "="],
      ["plain", " "],
      ["number", "42"],
      ["plain", " "],
      ["punct", "+"],
      ["plain", " "],
      ["ident", "y"],
    ])
  })

  it("handles line and block comments", () => {
    expect(kinds("a // hi\n/* x */ b")).toEqual([
      ["ident", "a"],
      ["plain", " "],
      ["comment", "// hi"],
      ["plain", "\n"],
      ["comment", "/* x */"],
      ["plain", " "],
      ["ident", "b"],
    ])
  })

  it("handles strings, escapes and templates", () => {
    expect(kinds(`"a\\"b" 'c' \`d\${e}\``)).toEqual([
      ["string", `"a\\"b"`],
      ["plain", " "],
      ["string", "'c'"],
      ["plain", " "],
      ["string", "`d${e}`"],
    ])
  })

  it("survives unterminated constructs", () => {
    expect(kinds(`"oops`)).toEqual([["string", `"oops`]])
    expect(kinds("/* oops")).toEqual([["comment", "/* oops"]])
  })

  it("does not treat .5 as punctuation", () => {
    expect(kinds("x = .5")).toContainEqual(["number", ".5"])
  })
})

describe("highlight", () => {
  it("wraps tokens and escapes markup", () => {
    expect(highlight("a < b && '<x>'")).toBe(
      '<span class="tok-ident">a</span> <span class="tok-punct">&lt;</span> <span class="tok-ident">b</span> ' +
        '<span class="tok-punct">&amp;</span><span class="tok-punct">&amp;</span> ' +
        `<span class="tok-string">'&lt;x&gt;'</span>`,
    )
  })

  it("escapes without double-encoding", () => {
    expect(escapeHtml("&<>")).toBe("&amp;&lt;&gt;")
  })
})
