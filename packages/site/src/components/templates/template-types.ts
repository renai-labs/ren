export interface Listing {
  categories: string[]
  examplePrompts: string[]
  body: string
  image?: string
}

export interface TemplateSummary {
  slug: string
  name: string
  description: string
  publisher: string
  listing: Listing
}

export interface Addition {
  kind: string
  name: string
  detail: string
  icon?: string
}

export interface TemplateDetail extends TemplateSummary {
  additions: Addition[]
}
