import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  isListColor,
  listColorCssValue,
  normalizeItemColor,
  PLANOMY_LIST_COLORS,
  chooseAutomaticListColor,
  resolveEventColor,
  resolveInheritedColor,
  resolveItemColor,
  resolveTimelineColor,
} from './list-colors.ts'

test('approved List colors are unique, stable tokens', () => {
  const ids = PLANOMY_LIST_COLORS.map(({ id }) => id)
  assert.equal(new Set(ids).size, 10)
  assert.equal(isListColor('blue'), true)
  assert.equal(isListColor('neon-chartreuse'), false)
})

test('List colors resolve through theme-aware CSS variables', () => {
  assert.equal(listColorCssValue('violet'), 'var(--list-color-violet)')
  assert.equal(listColorCssValue(null), 'var(--list-color-neutral)')
})

test('every curated color has light and dark theme token definitions', () => {
  const styles = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8')
  const light = styles.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  const dark = styles.match(/\.dark\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  for (const { id } of PLANOMY_LIST_COLORS) {
    assert.match(light, new RegExp(`--list-color-${id}:`))
    assert.match(dark, new RegExp(`--list-color-${id}:`))
  }
})

test('item colors inherit from Lists until an override is chosen', () => {
  assert.equal(normalizeItemColor(undefined), null)
  assert.equal(normalizeItemColor('teal'), 'teal')
  assert.equal(resolveItemColor(null, 'orange'), 'orange')
  assert.equal(resolveItemColor('pink', 'orange'), 'pink')
  assert.throws(() => normalizeItemColor('neon-chartreuse'), /approved palette/)
})

test('category colors inherit from Lists without item-level overrides', () => {
  assert.equal(resolveInheritedColor('pink', 'orange'), 'pink')
  assert.equal(resolveInheritedColor(null, 'orange'), 'orange')
  assert.equal(resolveInheritedColor(undefined, null), null)
})

test('event colors override category and list colors', () => {
  assert.equal(resolveEventColor('pink', 'green', 'blue'), 'pink')
  assert.equal(resolveEventColor(null, 'green', 'blue'), 'green')
  assert.equal(resolveEventColor(undefined, null, 'blue'), 'blue')
  assert.equal(resolveEventColor('pink', 'green', 'blue', 'automatic'), 'green')
  assert.equal(resolveEventColor('pink', null, 'blue', 'automatic'), 'blue')
  assert.equal(resolveEventColor('pink', null, null, 'automatic'), 'pink')
})

test('automatic timeline colors avoid adjacent repeats and stay deterministic', () => {
  const first = chooseAutomaticListColor(['teal', 'teal'], 'task:neighbor-seed')
  assert.notEqual(first, 'teal')
  assert.equal(chooseAutomaticListColor(['teal', 'teal'], 'task:neighbor-seed'), first)
  assert.equal(chooseAutomaticListColor([], 'event:recurring-series'), chooseAutomaticListColor([], 'event:recurring-series'))
})

test('timeline color priority is explicit, inherited, stored automatic, then stable fallback', () => {
  assert.equal(resolveTimelineColor({ itemColor: 'pink', colorSource: 'explicit', categoryColor: 'green', listColor: 'blue', identity: 'item' }), 'pink')
  assert.equal(resolveTimelineColor({ itemColor: 'pink', colorSource: 'automatic', categoryColor: 'green', listColor: 'blue', identity: 'item' }), 'green')
  assert.equal(resolveTimelineColor({ itemColor: 'pink', colorSource: 'automatic', identity: 'item' }), 'pink')
  assert.equal(resolveTimelineColor({ itemColor: null, identity: 'item' }), resolveTimelineColor({ itemColor: null, identity: 'item' }))
})
