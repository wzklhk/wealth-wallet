// Normalize driver timestamps only at the HTTP boundary. SQL comparisons use driver-native values.
export function responseDates(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(responseDates)
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value
  const result: Record<string,unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string' && /^(created|updated|voided)_at$/.test(key)) {
      result[key] = item.replace(' ', 'T')
    } else result[key] = typeof item === 'object' ? responseDates(item) : item
  }
  return result
}
