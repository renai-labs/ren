# Ren templates

Templates are ready-made setups for Ren. A template can add agents, apps, schedules, channels, and tasks to a space.

## Browse the live catalog

- [List templates](https://api.useren.ai/template-catalog): a public JSON catalog. Each entry has a name, description, slug, and listing details.
- To read a specific template, take the slug from `https://useren.ai/templates/<slug>/` and request `https://api.useren.ai/template-catalog/<slug>`. The response describes what the template installs and includes its onboarding tasks. A missing template returns `404`.
- [Browse and install in the browser](https://useren.ai/templates/).

Programmatic installs require sign-in. See the [Ren API reference](https://useren.ai/docs/developers/api/) and the [OpenAPI document](https://api.useren.ai/openapi.json) for how to preview a template before applying it.
