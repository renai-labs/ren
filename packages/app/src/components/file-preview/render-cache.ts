export function renderCache<Key extends number | string, Args extends unknown[], Result>(
  render: (key: Key, ...args: Args) => Promise<Result>,
  limit = Infinity,
) {
  const cache = new Map<Key, Promise<Result>>()
  return (key: Key, ...args: Args) => {
    const cached = cache.get(key)
    if (cached) return cached
    const pending = render(key, ...args)
    cache.set(key, pending)
    if (cache.size > limit) cache.delete(cache.keys().next().value ?? key)
    return pending
  }
}
