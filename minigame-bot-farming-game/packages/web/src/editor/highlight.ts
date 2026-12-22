export type TokenType = "comment" | "string" | "number" | "keyword" | "ident" | "punct" | "plain"

export interface Token {
  readonly type: TokenType
  readonly value: string
}

const KEYWORDS = new Set([
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "default",
  "delete",
  "do",
  "else",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "let",
  "new",
  "null",
  "of",
  "return",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "yield",
])

const NUMBER = /^(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+)/

const isIdentStart = (ch: string) => /[A-Za-z_$]/.test(ch)
const isIdentPart = (ch: string) => /[\w$]/.test(ch)

/** Small JavaScript tokenizer for the editor's syntax overlay. Never throws. */
export function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  const push = (type: TokenType, value: string) => tokens.push({ type, value })

  while (i < source.length) {
    const ch = source[i] ?? ""
    const next = source[i + 1] ?? ""

    if (ch === "/" && next === "/") {
      const end = source.indexOf("\n", i)
      const stop = end === -1 ? source.length : end
      push("comment", source.slice(i, stop))
      i = stop
      continue
    }

    if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2)
      const stop = end === -1 ? source.length : end + 2
      push("comment", source.slice(i, stop))
      i = stop
      continue
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1
      while (j < source.length) {
        const c = source[j]
        if (c === "\\") {
          j += 2
          continue
        }
        if (c === ch) {
          j += 1
          break
        }
        j += 1
      }
      const stop = Math.min(j, source.length)
      push("string", source.slice(i, stop))
      i = stop
      continue
    }

    if (/\d/.test(ch) || (ch === "." && /\d/.test(next))) {
      const match = NUMBER.exec(source.slice(i))
      if (match) {
        push("number", match[0])
        i += match[0].length
        continue
      }
    }

    if (isIdentStart(ch)) {
      let j = i + 1
      while (j < source.length && isIdentPart(source[j] ?? "")) j += 1
      const value = source.slice(i, j)
      push(KEYWORDS.has(value) ? "keyword" : "ident", value)
      i = j
      continue
    }

    if (/[{}()[\].,;:?=+\-*/%<>!&|^~]/.test(ch)) {
      push("punct", ch)
      i += 1
      continue
    }

    push("plain", ch)
    i += 1
  }

  return tokens
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>]/g, (ch) => ESCAPES[ch] ?? ch)
}

/** Highlighted HTML for the `<pre>` overlay; every token is escaped. */
export function highlight(source: string): string {
  let html = ""
  for (const token of tokenize(source)) {
    const text = escapeHtml(token.value)
    html += token.type === "plain" ? text : `<span class="tok-${token.type}">${text}</span>`
  }
  return html
}
