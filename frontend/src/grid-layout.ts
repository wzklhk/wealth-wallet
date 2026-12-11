export type GridColumns = 1 | 2 | 3

export function isGridColumns(value: unknown): value is GridColumns {
  return value === 1 || value === 2 || value === 3
}
