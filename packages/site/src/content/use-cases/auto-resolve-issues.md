---
title: Auto-resolve issues
summary: "Ren picks up bug reports from PostHog, Slack or Linear, finds the root cause and opens merge-ready, end-to-end tested pull requests."
order: 4
link: Explore issues
embed:
  src: issues-real.html
  query: "embed=.media&has=R1&bd=uc4"
faq:
  - question: Can AI automatically fix production bugs?
    answer: "Yes. Ren finds the root cause and opens a tested pull request that is ready to merge."
  - question: Which tools does Ren work with?
    answer: "The ones you already use, such as PostHog, Slack, Linear, AWS, Langfuse and GitHub. Ren has 350+ apps, and you can add your own webhooks, skills and MCP servers."
  - question: Does Ren merge code without a human?
    answer: "Not by default. A person reviews the pull request and merges it. You can change this, and let agents merge."
  - question: Is it safe to give an AI agent access to production?
    answer: "Agents work on a machine in the cloud, and never see the real value of a secret. Ren adds it to a request on the way out, and only for the websites you list. Permission rules ask before an action or deny it, and limits stop a task after a set number of runs and handoffs."
  - question: How is Ren different from Sentry Seer, Devin or Cursor?
    answer: "Ren is open source, and the factory is a file in your repository. You choose the machines, the models and the tools it runs with."
  - question: How long does setup take?
    answer: "A few minutes. Send useren.ai/onboard to your coding agent. It sets Ren up from your repository, and asks before it changes anything."
---

A bug report comes in from PostHog, Slack or Linear, and Ren starts on it. It reads your logs, sessions and traces, finds the root cause and writes it up. After you approve, its agents build the fix, review it and test it end to end.

## What you hand off

| Hand off           | What Ren does                                                               |
| ------------------ | --------------------------------------------------------------------------- |
| Bug reports        | Triages each report and writes up the root cause, the way your engineers do |
| Open pull requests | Fixes merge conflicts, and keeps each pull request ready to merge           |
| Broken deploys     | Opens a pull request that fixes the deploy                                  |

## How it works

1. A report arrives as a PostHog alert, a Slack message, a Linear issue or a webhook.
2. Ren reads AWS logs, PostHog sessions and Langfuse traces, and writes a root cause report.
3. When the report needs a decision, Ren asks you in the Slack thread. You choose when it asks.
4. After you approve, the [factory](/docs/factory/) takes over. One agent builds the fix, one reviews it and one tests it.
5. Ren opens a pull request with before and after screenshots, passing tests and an end-to-end test report.

## You stay in charge

- A person reviews the root cause report, and the pull request before it merges.
- Set how many times each agent can run on a task, and how many handoffs a task gets. At a limit, the task stops under **Needs review**.
- A [permission](/docs/permissions/) rule can ask before an action, such as every `git push`, or deny it.
- Ren never gives the real value of a [secret](/docs/credentials/) to an agent. It adds the value to a request on the way out, and only for the websites you list.
