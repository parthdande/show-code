export type ShowFile = {
  kind: 'file'
  source: string
  path: string
  symbol?: string
  startLine: number
  endLine: number
  // .md files: leaf's terminal rendering of source, when leaf is installed.
  rendered?: string
}
export type ShowDiff = {
  kind: 'diff'
  text: string
  path: string
  title: string
}
export type ShowView = ShowFile | ShowDiff

declare module 'claude-code' {
  interface PluginState {
    'show-code': { view: ShowView }
  }
}
