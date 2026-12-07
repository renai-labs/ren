import { glob } from "astro/loaders"
import { defineCollection, reference } from "astro:content"
import { z } from "astro/zod"

export const collections = {
  authors: defineCollection({
    loader: glob({ pattern: "*.yaml", base: "./src/content/authors" }),
    schema: (context) => z.object({ name: z.string(), role: z.string(), avatar: context.image().optional() }),
  }),
  blog: defineCollection({
    loader: glob({ pattern: "*/index.mdx", base: "./src/content/blog" }),
    schema: (context) =>
      z.object({
        title: z.string(),
        subtitle: z.string().optional(),
        description: z.string(),
        date: z.coerce.date(),
        category: z.enum(["Article"]).default("Article"),
        author: reference("authors"),
        cover: z.object({ src: context.image(), alt: z.string() }).optional(),
        theme: z.enum(["dark", "light"]).optional(),
      }),
  }),
  docs: defineCollection({
    loader: glob({ pattern: "**/*.mdx", base: "./src/content/docs" }),
    schema: z.object({
      title: z.string(),
      description: z.string(),
      icon: z.string().optional(),
      hero: z.boolean().default(false),
    }),
  }),
  useCases: defineCollection({
    loader: glob({ pattern: "*.md", base: "./src/content/use-cases" }),
    schema: z.object({
      title: z.string(),
      summary: z.string(),
      order: z.number(),
      link: z.string(),
      embed: z.object({ src: z.string(), query: z.string() }),
      faq: z.array(z.object({ question: z.string(), answer: z.string() })),
    }),
  }),
}
