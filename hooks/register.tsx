import type { Register } from 'claude-code'
import type { ShowDiff, ShowFile, ShowView } from '../types'

const PANE = 'show-code'
// Bare /show-code shows the mod's own code.
const SELF = 'hooks/register.tsx'
const view = { plugin: 'show-code', key: 'view' } as const

// Braces that count: not inside a string literal, not after a // comment.
// shortcut: raw strings with embedded quotes/braces are counted; rare,
// and wrong by only a few lines, so not worth a full lexer.
function countedBraces(line: string) {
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
function extractSource(source: string, symbol?: string) {
  const lines = source.split('\n')
  if (!symbol) return { startLine: 1, endLine: lines.length }
  const last = (pred: (line: string) => boolean) => {
    for (let i = lines.length - 1; i >= 0; i--) if (pred(lines[i])) return i
    return -1
  }
  let start: number
  if (/\s/.test(symbol)) {
    // A route like "DELETE /todos/{id}": the handler registers the base
    // path ("DELETE /todos/") and reads the {id} off the URL, so match the
    // route with its {params} stripped. The last occurrence wins, and the
    // preferred one is a handler line — so the endpoint list at the top of
    // the file never claims the mark.
    const base = symbol.replace(/\{[^}]*\}/g, '')
    start = last(line => line.includes(base) && /\bfunc\b|HandleFunc|Handle\b|Router/.test(line))
    if (start === -1) start = last(line => line.includes(base))
  } else {
    const re = new RegExp(`^[ \\t]*(func\\s+)?(\\([^)]*\\)\\s+)?${symbol}\\s*\\(`)
    start = last(line => re.test(line))
    if (start === -1) start = last(line => line.includes(symbol))
  }
  if (start === -1) return { startLine: 0, endLine: 0 } // not found: nothing marked
  // A match on a comment: swallow the whole contiguous block above it, so
  // the doc comment ("// DELETE /todos/{id} — …") stays inside the mark.
  while (start > 0 && /^\s*(\/\/|\/\*|\*)/.test(lines[start - 1]) && lines[start - 1].trim() !== '') {
    start--
  }

  let depth = 0
  let sawOpen = false
  let end = start
  for (let i = start; i < lines.length; i++) {
    const { open, close } = countedBraces(lines[i])
    depth += open - close
    sawOpen = sawOpen || open > 0
    end = i
    if (sawOpen && depth <= 0) break
  }
  return { startLine: start + 1, endLine: end + 1 }
}

// .md files: leaf (leaf.rivolink.mg, `brew install leaf-markdown-viewer`)
// renders markdown to terminal text — headings, tables, and mermaid
// diagrams as ASCII art — which the engine's own Markdown leaf would only
// show as code fences. We pipe the source into `leaf --inline plain`
// (no interactive TUI, stdout only) and draw its lines in the pane; when
// leaf is not installed the pane falls back to the built-in Markdown.
async function renderMarkdown(eng: Parameters<Register>[0], source: string) {
  // stdout is capped at 4 MiB by the engine, same as $.fs.read.
  if (source.length > 4_000_000) return undefined
  const r = await eng.process
    .run(['leaf', '--inline', 'plain'], { stdin: source, timeoutMs: 15_000 })
    .catch(() => undefined)
  if (!r || r.exitCode !== 0 || !r.stdout.trim()) return undefined
  return r.stdout
}

// Live reload: the engine has no file watch, so poll the shown file's
// mtime. When it moves, re-read and re-mark, so the open pane follows
// edits without another ask. `watched` is module state on purpose: a hot
// reload resets it and session.start starts a fresh timer.
let watched: { path: string; mtimeMs: number } | undefined

async function poll(eng: Parameters<Register>[0]) {
  try {
    const { value } = await eng.state.get(view)
    if (!value || value.kind !== 'file') return
    if (!(await eng.ui.panes()).some(p => p.id === PANE)) return
    const stat = await eng.fs.stat(value.path).catch(() => undefined)
    if (!stat || (watched?.path === value.path && watched.mtimeMs === stat.mtimeMs)) return
    const source = await eng.fs.read(value.path).catch(() => undefined)
    if (source === undefined) return
    const { value: current } = await eng.state.get(view)
    if (!current || current.kind !== 'file' || current.path !== value.path) return
    const { startLine, endLine } = extractSource(source, value.symbol)
    watched = { path: value.path, mtimeMs: stat.mtimeMs }
    const rendered =
      /\.md$/i.test(value.path) ? await renderMarkdown(eng, source) : value.rendered
    await eng.state.set(view, { ...value, source, startLine, endLine, rendered })
  } catch {
    // A failed tick must not end the interval; the next period retries.
  }
}

// eng: the engine interface, renamed so `$` stays reserved for the hooks;
// the name avoids `open`, which the validator reads against $.ui.open.
async function ensurePane(eng: Parameters<Register>[0], v: ShowView) {
  const suffix =
    v.kind === 'diff'
      ? ` — ${v.title}`
      : v.symbol
        ? ` — ${v.symbol}`
        : ''
  await eng.ui.open({ id: PANE, title: `${v.path.split('/').pop() ?? v.path}${suffix}` })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'show-code',
      description: 'Open a pane showing a file, highlighted. /show-code [path]',
    })
    // isDeferred: false puts the tools in the prompt's tool list from the
    // start, so the model reaches for them without a ToolSearch round trip.
    await $.tool.register({
      name: 'show_code',
      description:
        'Show the user source code in a highlighted pane beside the chat. ' +
        'Use when they ask to see the code for a file, an endpoint, a function, or "how X works". ' +
        'The pane shows the whole file, scrollable, with the section they asked about marked. ' +
        'Markdown (.md) files render formatted instead: headings, tables, code fences, and mermaid diagrams drawn as ASCII art. ' +
        'Pass the file path, and the symbol (function name) that implements what they asked about; ' +
        'omit the symbol for the whole file unmarked.',
      inputSchema: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'The file to show, relative to the working directory or absolute.',
          },
          symbol: {
            type: 'string',
            description:
              'Optional: the function or method name to mark that section of the file.',
          },
        },
        required: ['path'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'show_diff',
      description:
        'Show a git diff of changes in a pane beside the chat, git-colored ' +
        '(additions green, removals red, line numbers in both gutters). ' +
        'Use when they ask what changed, what was modified, or to see a diff — ' +
        'for example "what did you change in the delete endpoint". ' +
        'Pass the unified diff text (git diff output, or one you assemble as ' +
        'unified hunks: @@ -oldStart,count +newStart,count @@ then space/+/- ' +
        'lines), the file path, and a short title like "delete endpoint changes".',
      inputSchema: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            description: 'The unified-diff text to display.',
          },
          path: {
            type: 'string',
            description: 'The file the diff is for, for the header.',
          },
          title: {
            type: 'string',
            description: 'A short description of the changes, shown in the header.',
          },
        },
        required: ['text', 'path'],
      },
      isDeferred: false,
    })
    // Live reload for the open pane; hot reload cancels this timer and
    // this hook starts a fresh one.
    $.clock.every(1000, () => {
      void poll($)
    })
    return next(e)
  })

  on('command.run', { command: 'show-code' }, async ($, e) => {
    const target = e.args?.trim() || SELF
    let source: string
    try {
      source = await $.fs.read(target)
    } catch {
      return { text: `Could not read ${target}.` }
    }
    const f: ShowFile = {
      kind: 'file',
      source,
      path: target,
      startLine: 1,
      endLine: source.split('\n').length,
    }
    await $.state.set(view, f)
    await ensurePane($, f)
    return { text: `Showing ${target} in the pane.` }
  })

  on('tool.call', { tool: 'mcp__show-code__show_code' }, async ($, e) => {
    // Tool arguments sit beside `e.tool`, not under e.input: e.path, e.symbol.
    const input = { path: e.path as string, symbol: e.symbol as string | undefined }
    let source: string
    try {
      source = await $.fs.read(input.path)
    } catch {
      return {
        deny: `could not read ${input.path}; pass a path relative to the working directory or an absolute one`,
      }
    }
    const { startLine, endLine } = extractSource(source, input.symbol)
    const f: ShowFile = {
      kind: 'file',
      source,
      path: input.path,
      symbol: input.symbol,
      startLine,
      endLine,
    }
    // .md: terminal rendering through leaf (headings, tables, mermaid as
    // ASCII art); undefined when leaf is missing and the pane falls back
    // to the engine's Markdown leaf.
    if (/\.md$/i.test(input.path)) f.rendered = await renderMarkdown($, source)
    await $.state.set(view, f)
    await ensurePane($, f)
    const marked = startLine > 0 ? ` — marked lines ${startLine}–${endLine}` : ''
    return { result: `Opened ${input.path} in the show-code pane${marked}.` }
  })

  on('tool.call', { tool: 'mcp__show-code__show_diff' }, async ($, e) => {
    const input = {
      text: e.text as string,
      path: e.path as string,
      title: (e.title as string | undefined) ?? 'diff',
    }
    // git diff output leads with ---/+++ file headers, so look for a hunk
    // anywhere, not at the start.
    if (!/(^|\n)@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(input.text)) {
      return {
        deny: 'text is not a unified diff: it must contain @@ -a,b +c,d @@ hunks; pass git diff output',
      }
    }
    const d: ShowDiff = { kind: 'diff', text: input.text, path: input.path, title: input.title }
    await $.state.set(view, d)
    await ensurePane($, d)
    return { result: `Showing the ${input.title} diff of ${input.path} in the pane.` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Code, Markdown, Text } = $.ui.resolve(e)
    const { value } = await $.state.get(view)
    if (!value) {
      return (
        <Box flexDirection="column">
          <Text dimColor>Nothing to show yet. Ask Claude to show you some code or a diff.</Text>
        </Box>
      )
    }
    const name = value.path.split('/').pop() ?? value.path

    if (value.kind === 'diff') {
      // Drawn by us: this theme's diff colors (diffAdded/diffRemoved)
      // render faint on the terminal, so +/- lines use the stronger
      // success/error keys, headers the accent, file headers dim.
      return (
        <Box flexDirection="column" gap={1} borderStyle="round" borderColor="claude">
          <Box flexDirection="row" gap={2}>
            <Text color="claude">{name}</Text>
            <Text color="success">{value.title}</Text>
          </Box>
          <Text dimColor>{value.path}</Text>
          <Box flexDirection="column">
            {value.text.split('\n').map((line, i) => {
              let color: string | undefined
              // File headers first: --- / +++ look like remove/add otherwise.
              if (line.startsWith('---') || line.startsWith('+++')) color = 'inactive'
              else if (line.startsWith('@@')) color = 'claude'
              else if (line.startsWith('+')) color = 'success'
              else if (line.startsWith('-')) color = 'error'
              return (
                <Text key={i} color={color}>
                  {line === '' ? ' ' : line}
                </Text>
              )
            })}
          </Box>
        </Box>
      )
    }

    // Markdown files: leaf's terminal rendering when we have it — its
    // ASCII art (mermaid included) only survives a monospace line-by-line
    // draw, so the leaf is the fallback, not the renderer.
    if (/\.md$/i.test(value.path)) {
      const body = value.rendered ? (
        <Box key="leaf" flexDirection="column">
          {value.rendered.split('\n').map((line, i) => (
            <Text key={i}>{line === '' ? ' ' : line}</Text>
          ))}
        </Box>
      ) : (
        <Markdown key="markdown" text={value.source} />
      )
      return (
        <Box flexDirection="column" gap={1} borderStyle="round" borderColor="claude">
          <Box flexDirection="row" gap={2}>
            <Text color="claude">{name}</Text>
            <Text color="success">{value.source.split('\n').length} lines</Text>
            {value.rendered ? <Text dimColor>leaf</Text> : null}
            <Text dimColor>{value.path}</Text>
          </Box>
          {body}
        </Box>
      )
    }

    const lines = value.source.split('\n')
    const marked =
      Boolean(value.symbol) && value.startLine > 0 && value.startLine <= lines.length
    // Line numbers are drawn by us: Code's built-in gutter is dim by design
    // (its colour is the engine's, never the plugin's) and reads as nothing
    // on the terminal. Numbers in the theme's `inactive` color, marked lines
    // in the accent color.
    return (
      <Box flexDirection="column" gap={1} borderStyle="round" borderColor="claude">
        <Box flexDirection="row" gap={2}>
          <Text color="claude">{name}</Text>
          <Text color="success">{lines.length} lines</Text>
          <Text dimColor>{value.path}</Text>
        </Box>
        {marked && (
          <Text color="warning">
            {value.symbol} — lines {value.startLine}–{value.endLine}
          </Text>
        )}
        <Box flexDirection="column">
          {(() => {
            // Which lines are comments, tracked across block comments.
            const comment = new Array(lines.length).fill(false)
            let inBlock = false
            lines.forEach((line, i) => {
              const t = line.trim()
              const startsBlock = t.startsWith('/*')
              const endsBlock = t.endsWith('*/')
              comment[i] = inBlock || t.startsWith('//') || startsBlock
              inBlock = inBlock ? !endsBlock : startsBlock && !endsBlock
            })
            const row = (line: string, i: number) => {
              const n = i + 1
              const inMark = marked && n >= value.startLine && n <= value.endLine
              const dim = comment[i] && !inMark
              return (
                <Box key={n} flexDirection="row">
                  <Text color={inMark ? 'claude' : 'inactive'}>{String(n).padStart(4)}</Text>
                  <Text color={dim ? 'inactive' : undefined}>{line === '' ? ' ' : line}</Text>
                </Box>
              )
            }
            // The marked section sits in its own rounded block: the fill got
            // read as greyed-out code, so it is the outline only.
            return (
              <>
                <Box key="before" flexDirection="column">
                  {lines.slice(0, marked ? value.startLine - 1 : lines.length).map(row)}
                </Box>
                {marked && (
                  <Box key="mark" flexDirection="column" borderStyle="round" borderColor="claude">
                    {lines.slice(value.startLine - 1, value.endLine).map(row)}
                  </Box>
                )}
                {marked && (
                  <Box key="after" flexDirection="column">
                    {lines.slice(value.endLine).map(row)}
                  </Box>
                )}
              </>
            )
          })()}
        </Box>
      </Box>
    )
  })
}
