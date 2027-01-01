import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractSource } from '../hooks/extract-source.ts'

test('arrow function without braces marks only its line', () => {
  const src = [
    'export const total = () => items.length', // line 1
    '',                                        // line 2
    'function other() {',                     // line 3
    '  return 2',
    '}',
  ].join('\n')
  assert.deepEqual(extractSource(src, 'total'), { startLine: 1, endLine: 1 })
})

test('symbol with regex specials still finds the function', () => {
  const src = [
    'function myXfunc() {',
    '  return 0',
    '}',
    'function my.func() {',
    '  return 1',
    '}',
  ].join('\n')
  assert.deepEqual(extractSource(src, 'my.func'), { startLine: 4, endLine: 6 })
})

test('go route with params marks the handler', () => {
  const src = [
    '// Endpoints:',
    '//   DELETE /todos/{id} — remove one',
    'func main() {',
    '  mux.HandleFunc("DELETE /todos/{id}", removeTodo)',
    '}',
    'func removeTodo(w http.ResponseWriter, r *http.Request) {',
    '  w.WriteHeader(200)',
    '}',
  ].join('\n')
  // The mark is the registration line: the handler the route dispatches to
  // is a separate symbol, markable on its own.
  assert.deepEqual(extractSource(src, 'DELETE /todos/{id}'), { startLine: 4, endLine: 4 })
})

test('missing symbol returns zero range', () => {
  assert.deepEqual(extractSource('function a() { return 1 }', 'nope'), { startLine: 0, endLine: 0 })
})

test('doc comment above function is included in mark', () => {
  const src = [
    '// Add two numbers.',
    '//',
    '// It also documents a second line.',
    'func add(a, b int) int {',
    '  return a + b',
    '}',
  ].join('\n')
  assert.deepEqual(extractSource(src, 'add'), { startLine: 1, endLine: 6 })
})

test('doc comment above JS-keyword declaration marks the whole handler', () => {
  // `function add(` only matches via the includes fallback, not the
  // func/regex predicate — with the comment swallowing the start, the walk
  // must still consume the signature, not stop at it.
  const src = [
    '// Add two numbers.',
    'function add(a, b) {',
    '  return a + b',
    '}',
  ].join('\n')
  assert.deepEqual(extractSource(src, 'add'), { startLine: 1, endLine: 4 })
})

