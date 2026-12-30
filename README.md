<p align="center">
  <img src="docs/logo.png" alt="show-code" width="320">
</p>

# show-code

A Claude Code **mod** (plugin) that shows source code — and git diffs — in a pane beside the chat.

Ask in plain words:

> "show me the code for the health endpoint"
> "what did you change in the delete endpoint"

… and the AI opens the file next to the conversation, scrollable, with **only the section you asked about boxed and marked**. No `/show-code` typing, no paths. The mod registers tools the AI calls on its own.

![show-code pane open beside the chat](docs/screenshot.png)

## What you see

- **File mode** — the whole file, with a visible line-number gutter on the left, comment lines in lighter grey, and the requested section (function, method, or route handler) in its own rounded accent-colored block. The header shows the filename, line count, and path.
- **Diff mode** — a unified diff, colored the git way: `+` lines green, `−` lines red, `@@` hunk headers in the accent color, `---`/`+++` file headers dim.
- **Markdown mode** — `.md` files are piped through **leaf** (`brew install leaf-markdown-viewer`), the terminal Markdown renderer that draws mermaid diagrams as ASCII art: the pane shows headings, tables, and the diagrams as box-drawing boxes and arrows. When leaf is not installed the pane falls back to the engine's built-in `Markdown` leaf (headings, tables, code fences).

![a .md file rendered in the pane through leaf — mermaid diagram and pie chart as ASCII art](docs/md-render.png)
- **Live reload** — while a file pane is open, a one-second poll watches the file's `mtime`; when it moves, the pane re-reads and re-marks the section, so edits in your editor show up without another ask. Diffs are snapshots and don't reload.

## Install

In Claude Code:

```
/plugin install show-code --marketplace parthdande/show-code
```

That's it. The AI starts using it on its own in the next session — just ask to see code.

**Optional extras**

- For `.md` files rendered through leaf (mermaid diagrams as ASCII art): `brew install leaf-markdown-viewer`. Without it the pane falls back to Claude's own Markdown renderer.
- A manual fallback command: `/show-code [path]` opens any file in the pane without asking the AI.

## Maintainer notes

This repository *is* the marketplace: the `.claude-plugin/marketplace.json` beside `plugin.json` lists the mod and this folder as its source, so `--marketplace parthdande/show-code` points at it. Anyone can also add it without a clone, from any Claude Code version that reads GitHub marketplaces:

```
/plugin marketplace add parthdande/show-code
```

The natural-language behavior needs no install-time configuration: the tool descriptions registered in `session.start` carry it.

## How it works

The mod's internals — request flow, hooks, section finding, pane rendering, state, live reload, diagrams, debugging notes, and known trade-offs — are documented in **[docs/architecture.md](docs/architecture.md)**.
