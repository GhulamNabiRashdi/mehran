// Lookup tables keyed by words from the user's program. A plain {} inherits names such
// as "constructor" and "toString", so `"toString" in table` would be true and a valid
// variable called toString would be rejected. These tables have no prototype at all.
export function table<T>(entries: Record<string, T>): Readonly<Record<string, T>> {
  return Object.freeze(Object.assign(Object.create(null) as Record<string, T>, entries));
}
