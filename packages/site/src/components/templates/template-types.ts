import type { TemplateListing, TemplateSummary as ApiTemplateSummary, TemplateUsedApp } from "@ren/client"

// The listing as the site shows it: optional fields filled in, and the categories in one flat list.
export interface Listing {
  categories: Array<NonNullable<TemplateListing["categories"]>[string][number]>
  examplePrompts: NonNullable<TemplateListing["examplePrompts"]>
  body: NonNullable<TemplateListing["body"]>
  image?: NonNullable<TemplateListing["image"]>
}

export type TemplateSummary = Pick<ApiTemplateSummary, "slug" | "name" | "description"> & { listing: Listing }

// One row of the detail page, derived from the template's fragment and the apps it uses.
export interface Addition {
  kind: string
  name: string
  detail: string
  icon?: NonNullable<TemplateUsedApp["icon"]>
}

export type TemplateDetail = TemplateSummary & { additions: Addition[] }
