# show-code

A Claude Code **mod** (plugin) that shows source code — and git diffs — in a pane beside the chat.

Ask in plain words:

> "show me the code for the health endpoint"
> "what did you change in the delete endpoint"

… and the AI opens the file next to the conversation, scrollable, with **only the section you asked about boxed and marked**. No `/show-code` typing, no paths. The mod registers tools the AI calls on its own.

## Install

In Claude Code:

```
/plugin install show-code --marketplace parthdande/show-code
```

That's it. The AI starts using it on its own in the next session — just ask to see code. Optional: for `.md` files rendered through leaf (mermaid diagrams as ASCII art), install `leaf` (`brew install leaf-markdown-viewer`); without it the pane falls back to Claude's own Markdown renderer.

## What you see

- **File mode** — the whole file, with a visible line-number gutter on the left, comment lines in lighter grey, and the requested section (function, method, or route handler) in its own rounded accent-colored block. The header shows the filename, line count, and path.
- **Diff mode** — a unified diff, colored the git way: `+` lines green, `−` lines red, `@@` hunk headers in the accent color, `---`/`+++` file headers dim.
- **Markdown mode** — `.md` files are piped through **leaf** (`brew install leaf-markdown-viewer`), the terminal Markdown renderer that draws mermaid diagrams as ASCII art: the pane shows headings, tables, and the diagrams as box-drawing boxes and arrows. When leaf is not installed the pane falls back to the engine's built-in `Markdown` leaf (headings, tables, code fences). A leaf has no children, so no line numbers or marked-section box here.
- **Live reload** — while a file pane is open, a one-second poll watches the file's `mtime`; when it moves, the pane re-reads and re-marks the section, so edits in your editor show up without another ask. Diffs are snapshots and don't reload.

## How it works

### Request flow

```
You: "show me the health endpoint"
        |
        v
Model sees the show_code tool        (isDeferred: false)
        |
        v
tool.call hook  ->  $.fs.read(path)
        |
        v
extractSource(source, "GET /health")
   -> startLine / endLine
        |
        v
$.state.set(view)  +  $.ui.open(pane)
        |
        v
ui.render draws the pane: whole file,
section boxed, line numbers, comments dim
```

### Anatomy

```
show-code/
├── .claude-plugin/plugin.json   # manifest: name, version, types entry
├── hooks/
│   ├── hooks.json               # loads ./register.tsx
│   └── register.tsx             # all behaviour: hooks + pane rendering
└── types/index.d.ts             # PluginState contract (state key `view`)
```

A mod is an isolated bundle of hooks modules. It has no DOM, no Node, no direct UI access — everything goes through the `$` engine interface passed to each hook. JSX lives in `.tsx`, and the validator enforces rules like: `$` is reserved for hook handlers (helpers take a parameter named `eng`).

### Hooks used

| Hook | What it does |
| --- | --- |
| `session.start` | Registers the `/show-code` command and the two AI-callable tools. |
| `command.run` (`show-code`) | Manual fallback: reads a path from the command args (or the mod's own `register.tsx` if none given) and shows it. |
| `tool.call` (`mcp__show-code__show_code`) | Reads a file, finds the requested section, stores it in `$.state`, opens the pane. |
| `tool.call` (`mcp__show-code__show_diff`) | Validates the diff, stores it, opens the pane. |
| `ui.render` (Pane, `requestId: show-code`) | Draws whatever `$.state` holds. |

### Why the AI uses it without being asked

In `session.start`, the mod registers two tools with `isDeferred: false` and descriptions written *for the model*:

> "Show the user source code in a highlighted pane beside the chat. Use when they ask to see the code for a file, an endpoint, a function, or 'how X works'…"

Because `isDeferred: false`, both tools appear in the model's tool list from the start of every session — no tool-search round trip. When you ask for code in natural language, the model reads that description, calls `show_code` with a `path` and `symbol`, and the `tool.call` hook does the rest. The slash command is just a manual fallback.

Tool arguments arrive **beside** the event, not under `e.input`: the handler reads `e.path` / `e.symbol` / `e.text` / `e.title`. Plugin tool results must be a plain string (`return { result: '…' }`), and a refusal is `{ deny: '…' }`.

### Finding the section (`extractSource`)

Given a `symbol` — a function name like `count`, or a route like `DELETE /todos/{id}` — the mod locates its lines:

1. **Routes** (contain a space): strip `{params}` to get the base path the handler registers (`DELETE /todos/`), prefer lines that look like a handler (`HandleFunc`, `func`, `Router`), and take the **last** occurrence so an endpoint list in a file header comment never wins.
2. **Plain names**: match `func Name(` / method forms; fall back to the last line containing the name.
3. Swallow the contiguous comment block above the match, so the doc comment stays inside the mark.
4. Walk forward with a brace counter until the braces balance — the whole handler. `countedBraces` ignores braces inside string literals and after `//` comments, so a `{id}` in a comment doesn't collapse the range to one line.

No match → `{ startLine: 0, endLine: 0 }` and the file shows unmarked.

### Rendering the pane

`ui.render` reads `$.state` (key `view`, declared in `types/index.d.ts`) and builds a tree from `$.ui.resolve(e)` (`Box`, `Text`, …). Three render modes, chosen from what `view` holds:

```
ui.render reads $.state.view
        |
        +-- kind == "diff" ----> diff coloring (+ green, - red)
        |
        +-- path ends .md -----> leaf's terminal rendering as line rows
        |                         (mermaid as ASCII art); falls back to
        |                         <Markdown> leaf when leaf is missing
        |
        +-- otherwise ----------> line rows: numbers, dim comments,
                                  marked block in a rounded border
```

For `.md` files, the mod pipes the source into `leaf --inline plain` through `$.process.run` (a host command, no shell, stdin fed, 15 s timeout) and draws its lines one `Text` per row. The ASCII art only survives monospace line-by-line drawing, so the engine's `Markdown` leaf is the fallback, not the renderer: it would draw a ```mermaid fence as a plain code fence.

For code files, lines are drawn **by the mod**, not with the built-in `Code` component: its gutter is dim by design (the color is the engine's, never the plugin's) and unreadable on a terminal. Instead:

- Each row is `number` + `text`: numbers in `inactive` (accent `claude` inside the mark), comments in `inactive`, code in the default color.
- A state machine tracks `//` and `/* … */` blocks to dim comments; a comment *inside* the marked section stays bright.
- The marked section goes in its own `borderStyle="round"` `Box` — outline only. A background fill was tried and read as greyed-out code, so it was removed.
- The body `Box` is gapless, so line spacing stays tight; the outer frame uses `gap={1}`.

Diff mode draws each line with its own color: `---`/`+++` first (`inactive` — they look like remove/add otherwise), then `@@` (`claude`), `+` (`success`), `−` (`error`). The theme's `diffAdded`/`diffRemoved` keys render faint on the terminal, so the stronger `success`/`error` keys are used. A guard rejects non-diff text (requires a real `@@ -a,b +c,d @@` hunk anywhere in the text — real `git diff` output leads with `---`/`+++` headers) and tells the model to retry with proper hunks; the model self-corrects on the next call.

### State and the pane

One state value holds the current view: a discriminated union (`ShowFile | ShowDiff`). `ensurePane` calls `$.ui.open({ id: 'show-code', title })` before the render hook reads the state, so the pane always opens with fresh content. A render hook never writes state — writes happen only in handler closures.

## Diagrams

The same flows as Mermaid. A surface that renders Mermaid draws these as diagrams; one that does not shows them as code fences (the ASCII versions above always render).

Request flow:

```mermaid
flowchart TD
    A["You: show me the health endpoint"] --> B["Model calls show_code<br/>(isDeferred: false)"]
    B --> C["tool.call hook<br/>$.fs.read(path)"]
    C --> D["extractSource<br/>startLine / endLine"]
    D --> E["$.state.set(view) + $.ui.open(pane)"]
    E --> F["ui.render draws the pane"]
```

Render modes:

```mermaid
flowchart TD
    A["ui.render reads $.state.view"] --> B{"kind == diff?"}
    B -->|yes| C["Diff coloring<br/>+ green, - red"]
    B -->|no| D{"path ends .md?"}
    D -->|yes| E["leaf terminal rendering<br/>mermaid as ASCII art<br/>(fallback: Markdown leaf)"]
    D -->|no| F["Line rows<br/>numbers, dim comments,<br/>boxed marked section"]
```

Live reload:

```mermaid
sequenceDiagram
    participant Editor
    participant Poll as $.clock.every(1000)
    participant Disk
    participant Pane
    Editor->>Disk: edit file
    Poll->>Disk: $.fs.stat(path)
    Disk-->>Poll: mtime changed
    Poll->>Disk: $.fs.read(path)
    Poll->>Poll: extractSource (re-mark)
    opt .md file
        Poll->>Pane: $.process.run(leaf --inline plain)
    end
    Poll->>Pane: $.state.set(view)
    Pane-->>Editor: pane redraws
```

Leaf rendering (`.md` files):

```mermaid
flowchart LR
    A["show_code<br/>.md file"] --> B["$ .process.run<br/>( leaf --inline plain )<br/>stdin: file text"]
    B --> C{"exit 0 and<br/>non-empty?"}
    C -->|yes| D["view.rendered<br/>= leaf's lines"]
    C -->|no| E["view.rendered<br/>= undefined"]
    D --> F["pane: leaf lines<br/>(mermaid as ASCII art)"]
    E --> G["pane: <Markdown> leaf<br/>(engine's own renderer)"]
```

Mod structure (all of `hooks/register.tsx`, 405 lines):

```mermaid
pie showData
    "pane (ui.render)" : 134
    "helpers (extract/brace/leaf/poll)" : 97
    "session.start (register tools)" : 71
    "imports, constants, glue" : 34
    "command.run + show_diff" : 39
    "show_code handler" : 30
```

The pane renderer is by far the largest piece — it decides file vs diff vs leaf-rendered markdown and draws the box. The helpers (finding the section, counting braces, calling leaf, polling for edits) are second; the two `tool.call` handlers the model calls are each small.

## Maintainer notes

This repository *is* the marketplace: the `.claude-plugin/marketplace.json` beside `plugin.json` lists the mod and this folder as its source, so `--marketplace parthdande/show-code` points at it. Anyone can also add it without a clone, from any Claude Code version that reads GitHub marketplaces:

```
/plugin marketplace add parthdande/show-code
```

The natural-language behavior needs no install-time configuration: the tool descriptions registered in `session.start` carry it.

## Developing and debugging

- Edit the files under `~/local-plugins/show-code/`; an interactive session hot-reloads the hooks module at turn end. **New tools only work from the next turn.**
- Validate with `claude plugin validate ~/local-plugins/show-code` (add `--profile directory` for the stricter public-directory rules).
- Hook failures surface as dim transcript lines — e.g. `show-code: tool.call hook skipped: …` — and in the debug log. Common ones hit here: `e.input.path` (args are on `e`, not `e.input`), a `result` that isn't a plain string, relative paths resolved against the session's working directory, and JSX elements missing a `key`.
- Relative paths in `$.fs.read` resolve from the **session's working directory**, so pass absolute paths when in doubt.

## Known trade-offs

- **`.md` rendering needs leaf installed.** `brew install leaf-markdown-viewer` (or npm/cargo) puts `leaf` on the host; without it the pane falls back to the engine's own `Markdown` leaf (no diagrams). Rendering costs one host command per open and per live-reload tick (15 s timeout, skipped for files over 4 MiB).
- **No in-pane editor.** A live editor was tried; the pane's `Input` resets on state writes, so per-keystroke state sync broke navigation, and the risk of saving a slice over the whole file was too high. The pane is read-only by design.
- **Custom rendering trades token-level syntax colors** for a readable gutter, comment dimming, and a reliable section block. Line numbers and marks matter more for this use case.
- **Section finding is heuristic** (text + brace counting, not a parser). It works well for Go-style `HandleFunc` handlers and plain functions; exotic syntax may mark the wrong range, which the model can correct by re-asking with a different symbol.
- **Diff filtering is not done**: `show_diff` shows the diff text it is given. Narrowing to a single hunk (e.g. "only the health change") is left to the model assembling the diff, not the mod filtering it.
