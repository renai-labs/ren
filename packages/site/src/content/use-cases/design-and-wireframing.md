---
title: Design and wireframing
summary: "Ren turns feature requests into wireframes and clickable prototypes using your design system, ready to build."
order: 2
link: Explore design
embed:
  src: d1-thumbs.html
  query: "embed=.media&has=U6&bd=uc2"
faq:
  - question: Can AI design product features?
    answer: "Yes. Ren turns a feature request into wireframes and a clickable prototype that uses your components."
  - question: Does it replace designers?
    answer: "No. Ren gets you to a first version fast. Your designers decide what ships."
  - question: Does it work with Figma?
    answer: "Ren builds prototypes in code. To use Figma files as well, add Figma's MCP server as an app."
  - question: Which tools does Ren work with?
    answer: "The ones you already use, such as GitHub, Slack and Linear. Ren has 350+ apps, and you can add your own webhooks, skills and MCP servers."
  - question: How is Ren different from v0 or Lovable?
    answer: "Ren works in your codebase with your components, and hands the design you approve to the agents that build it. It is open source, and the factory is a file in your repository."
  - question: How long does setup take?
    answer: "A few minutes. Send useren.ai/onboard to your coding agent. It sets Ren up from your repository, and asks before it changes anything."
---

Give Ren a feature request, and it replies with wireframe options and a clickable prototype. The prototype is code that uses your components and design tokens, so it looks like your product. Approve a design, and the same space builds it.

## What you hand off

| Hand off       | What Ren does                                                                             |
| -------------- | ----------------------------------------------------------------------------------------- |
| Wireframes     | Turns a feature request into wireframes, with options to choose from                      |
| Prototypes     | Builds a clickable prototype with your components, and sends you a link to it             |
| Design to code | Hands the design you approve to the agents that build it, test it and open a pull request |

## How it works

1. Start from a Linear issue, a Slack message or a product spec.
2. Ren reads your codebase, your component library and your design tokens.
3. It replies in Slack with wireframe options and a link to the prototype.
4. Reply in the same Slack thread to ask for changes.
5. Approve a design. The [factory](/docs/factory/) builds it, reviews it and tests it, then opens a pull request with screenshots and test results.

## You stay in charge

- A person approves the design before an agent builds it.
- Ren uses only your components and design tokens.
- Set how many times each agent can run on a task, and how many handoffs a task gets. At a limit, the task stops under **Needs review**.
- Ren never gives the real value of a [secret](/docs/credentials/) to an agent. It adds the value to a request on the way out, and only for the websites you list.
