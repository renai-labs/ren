import type { CollectionEntry } from "astro:content"
import { getCollection, getEntry } from "astro:content"

const IMPORT_LINE = /^import .*$/gmu
const JSX_TAG = /<[^>]*>/gu
const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" })

export const listPosts = async () =>
  (await getCollection("blog")).toSorted((a, b) => b.data.date.getTime() - a.data.date.getTime())

export const authorOf = async (post: CollectionEntry<"blog">) => (await getEntry(post.data.author)).data

export const postMeta = (post: CollectionEntry<"blog">) => ({
  isoDate: post.data.date.toISOString().slice(0, 10),
  date: dateFormat.format(post.data.date),
  readingTime: `${Math.max(
    1,
    Math.round(
      (post.body ?? "").replaceAll(IMPORT_LINE, "").replaceAll(JSX_TAG, " ").split(/\s+/u).filter(Boolean).length / 230,
    ),
  )} min read`,
})
