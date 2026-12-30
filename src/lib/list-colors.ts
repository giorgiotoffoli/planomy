export const PLANOMY_LIST_COLORS = [
  { id: 'blue', label: 'Blue', cssVariable: '--list-color-blue' },
  { id: 'indigo', label: 'Indigo', cssVariable: '--list-color-indigo' },
  { id: 'violet', label: 'Violet', cssVariable: '--list-color-violet' },
  { id: 'pink', label: 'Pink', cssVariable: '--list-color-pink' },
  { id: 'red', label: 'Red', cssVariable: '--list-color-red' },
  { id: 'orange', label: 'Orange', cssVariable: '--list-color-orange' },
  { id: 'amber', label: 'Amber', cssVariable: '--list-color-amber' },
  { id: 'green', label: 'Green', cssVariable: '--list-color-green' },
  { id: 'teal', label: 'Teal', cssVariable: '--list-color-teal' },
  { id: 'cyan', label: 'Cyan', cssVariable: '--list-color-cyan' },
] as const

export type ListColor = (typeof PLANOMY_LIST_COLORS)[number]['id']
export type ItemColorSource = 'automatic' | 'explicit'

export type TimelineColorInput = {
  itemColor: ListColor | null | undefined
  colorSource?: ItemColorSource | null
  categoryColor?: ListColor | null
  listColor?: ListColor | null
  identity: string
  neighboringColors?: readonly (ListColor | null | undefined)[]
}

const listColorIds = new Set<string>(
  PLANOMY_LIST_COLORS.map(({ id }) => id),
)

export function isListColor(value: unknown): value is ListColor {
  return typeof value === 'string' && listColorIds.has(value)
}

export function normalizeItemColor(value: unknown): ListColor | null {
  if (value === null || value === undefined || value === '') return null
  if (!isListColor(value)) throw new Error('Choose a color from the approved palette.')
  return value
}

export function normalizeItemColorSource(value: unknown): ItemColorSource | null {
  if (value === null || value === undefined || value === '') return null
  if (value === 'automatic' || value === 'explicit') return value
  throw new Error('Choose a valid item color source.')
}

export function resolveItemColor(
  itemColor: ListColor | null | undefined,
  listColor: ListColor | null | undefined,
) {
  return itemColor ?? listColor ?? null
}

/** Resolve an item color from its optional Category override and parent List. */
export function resolveInheritedColor(
  categoryColor: ListColor | null | undefined,
  listColor: ListColor | null | undefined,
) {
  return categoryColor ?? listColor ?? null
}

/** Resolve an Event's explicit override before its shared Category/List color. */
export function resolveEventColor(
  eventColor: ListColor | null | undefined,
  categoryColor: ListColor | null | undefined,
  listColor: ListColor | null | undefined,
  colorSource?: ItemColorSource | null,
) {
  if (eventColor && colorSource !== 'automatic') return eventColor
  const inherited = resolveInheritedColor(categoryColor, listColor)
  if (inherited) return inherited
  if (eventColor) return eventColor
  return null
}

function paletteIndex(color: ListColor) {
  return PLANOMY_LIST_COLORS.findIndex((option) => option.id === color)
}

function stableIndex(seed: string) {
  let hash = 2166136261
  for (let index = 0; index < seed.length; index++) {
    hash ^= seed.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % PLANOMY_LIST_COLORS.length
}

export function chooseAutomaticListColor(
  neighboringColors: readonly (ListColor | null | undefined)[],
  seed: string,
): ListColor {
  const paletteSize = PLANOMY_LIST_COLORS.length
  const neighbors = neighboringColors.flatMap((color) => color ? [paletteIndex(color)] : [])
  const tieStart = stableIndex(seed)
  const ranked = PLANOMY_LIST_COLORS.map((option, index) => {
    const distance = neighbors.reduce((total, neighbor) => {
      const direct = Math.abs(index - neighbor)
      return total + Math.min(direct, paletteSize - direct)
    }, 0)
    const repeats = neighbors.filter((neighbor) => neighbor === index).length
    const rotation = (index - tieStart + paletteSize) % paletteSize
    return { color: option.id, score: distance - repeats * paletteSize, rotation }
  }).sort((left, right) => right.score - left.score || left.rotation - right.rotation)
  return ranked[0]!.color
}

/** Resolve explicit overrides, parent colors, stored automatic colors, then stable fallback. */
export function resolveTimelineColor(input: TimelineColorInput): ListColor {
  if (input.itemColor && input.colorSource !== 'automatic') return input.itemColor
  const inherited = resolveInheritedColor(input.categoryColor, input.listColor)
  if (inherited) return inherited
  if (input.itemColor) return input.itemColor
  return chooseAutomaticListColor(input.neighboringColors ?? [], input.identity)
}

export function listColorCssValue(color: ListColor | null | undefined) {
  const definition = PLANOMY_LIST_COLORS.find((item) => item.id === color)
  return definition
    ? `var(${definition.cssVariable})`
    : 'var(--list-color-neutral)'
}

export function listColorStyle(color: ListColor | null | undefined) {
  return { '--list-color': listColorCssValue(color) } as Record<string, string>
}

export function itemColorStyle(
  itemColor: ListColor | null | undefined,
  listColor: ListColor | null | undefined,
) {
  return listColorStyle(resolveItemColor(itemColor, listColor))
}

export function inheritedColorStyle(
  categoryColor: ListColor | null | undefined,
  listColor: ListColor | null | undefined,
) {
  return listColorStyle(resolveInheritedColor(categoryColor, listColor))
}

export function eventColorStyle(
  eventColor: ListColor | null | undefined,
  categoryColor: ListColor | null | undefined,
  listColor: ListColor | null | undefined,
  colorSource?: ItemColorSource | null,
  identity = 'event',
) {
  return listColorStyle(resolveTimelineColor({
    itemColor: eventColor,
    colorSource,
    categoryColor,
    listColor,
    identity,
  }))
}
