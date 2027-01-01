// Braces that count: not inside a string literal, not after a // comment.
// shortcut: raw strings with embedded quotes/braces are counted; rare,
// and wrong by only a few lines, so not worth a full lexer.
function countedBraces(line: string): { open: number; close: number } {
  let open = 0
  let close = 0
  let inStr = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inStr) {
      if (ch === '\\') i++
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === '/' && line[i + 1] === '/') break
    else if (ch === '{') open++
    else if (ch === '}') close++
  }
  return { open, close }
}

// Find the line where `symbol` is defined, include the comment block above
// it, then run on until its braces balance: the whole handler.
export function extractSource(source: string, symbol?: string): { startLine: number; endLine: number } {
  const lines = source.split('\n')
  if (!symbol) return { startLine: 1, endLine: lines.length }
  const last = (pred: (line: string) => boolean) => {
    for (let i = lines.length - 1; i >= 0; i--) if (pred(lines[i])) return i
    return -1
  }
  let start: number
  // The predicate that actually found `start` — the walk later uses it to
  // tell the symbol's own signature apart from the next declaration.
  let selfMatch: (line: string) => boolean
  if (/\s/.test(symbol)) {
    // A route like "DELETE /todos/{id}": the handler registers the base
    // path ("DELETE /todos/") and reads the {id} off the URL, so match the
    // route with its {params} stripped. The last occurrence wins, and the
    // preferred one is a handler line — so the endpoint list at the top of
    // the file never claims the mark.
    const base = symbol.replace(/\{[^}]*\}/g, '')
    const handler = (line: string) =>
      line.includes(base) && /\bfunc\b|HandleFunc|Handle\b|Router/.test(line)
    start = last(handler)
    selfMatch = handler
    if (start === -1) {
      start = last(line => line.includes(base))
      selfMatch = line => line.includes(base)
    }
  } else {
    const esc = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`^[ \\t]*(func\\s+)?(\\([^)]*\\)\\s+)?${esc}\\s*\\(`)
    start = last(line => re.test(line))
    selfMatch = line => re.test(line)
    if (start === -1) {
      start = last(line => line.includes(symbol))
      selfMatch = line => line.includes(symbol)
    }
  }
  if (start === -1) return { startLine: 0, endLine: 0 } // not found: nothing marked
  // A match on a comment: swallow the whole contiguous block above it, so
  // the doc comment ("// DELETE /todos/{id} — …") stays inside the mark.
  while (start > 0 && /^\s*(\/\/|\/\*|\*)/.test(lines[start - 1]) && lines[start - 1].trim() !== '') {
    start--
  }

  // A signature may split across lines ("function f(a: A," / "  b: B) {"):
  // a continuation's parens are unbalanced on that line; a new declaration's
  // are not.
  const balancedParens = (line: string) => {
    let n = 0
    for (const ch of line) {
      if (ch === '(') n++
      else if (ch === ')' && --n < 0) return false
    }
    return n === 0
  }
  let depth = 0
  let sawOpen = false
  let end = start
  for (let i = start; i < lines.length; i++) {
    const { open, close } = countedBraces(lines[i])
    if (i > start && !sawOpen) {
      // The symbol never opened a brace of its own: stop at the next
      // declaration that is not its own signature (else the walk runs on into
      // that next declaration's body), or at a brace it closes without having
      // opened (its region ends where the outer scope resumes).
      if (open > 0 && balancedParens(lines[i]) && !selfMatch(lines[i])) break
      if (open === 0 && close > 0) break
    }
    depth += open - close
    sawOpen = sawOpen || open > 0
    end = i
    if (sawOpen && depth <= 0) break
  }
  while (end > start && lines[end].trim() === '') end--
  return { startLine: start + 1, endLine: end + 1 }
}
