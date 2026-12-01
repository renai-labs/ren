import { getCollection } from "astro:content"

export const listUseCases = async () =>
  (await getCollection("useCases")).toSorted((a, b) => a.data.order - b.data.order)
