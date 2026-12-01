---
title: End-to-end tests on web and mobile
summary: "Ren writes, runs and maintains end-to-end tests for your web and mobile apps, and QAs every pull request with screen recordings."
order: 3
link: Explore testing
embed:
  src: e2e-tiles.html
  query: "embed=.media&has=E1&bd=uc3"
faq:
  - question: Can AI write end-to-end tests?
    answer: "Yes. Ren reads your code changes, writes tests in the framework you already use, and updates them as your app changes."
  - question: Does it work for mobile apps?
    answer: "Yes. Ren runs tests in iOS and Android simulators, and in web browsers."
  - question: What happens with flaky tests?
    answer: "Ren finds why a test is flaky and fixes the cause, so you stop adding retries."
  - question: Which tools does Ren work with?
    answer: "The ones you already use: common test frameworks, and apps such as GitHub, Slack and Linear. You can add your own webhooks, skills and MCP servers."
  - question: How is Ren different from QA Wolf or Momentic?
    answer: "Your tests live in your repository, in your framework. Ren is open source, and the factory is a file in your repository too."
  - question: How long does setup take?
    answer: "A few minutes. Send useren.ai/onboard to your coding agent. It sets Ren up from your repository, and asks before it changes anything."
---

Ren tests each pull request on web and mobile. It works out which flows the change touches, runs them in a browser and in a phone simulator, and leaves a report on the pull request with recordings.

## What you hand off

| Hand off            | What Ren does                                                                      |
| ------------------- | ---------------------------------------------------------------------------------- |
| Test coverage       | Writes end-to-end tests for new features and for the flows your product depends on |
| Flaky tests         | Finds why a test is flaky and fixes the cause                                      |
| QA on pull requests | Tests every pull request on web and mobile, with recordings as proof               |

## How it works

1. A pull request is ready for testing.
2. Ren starts a machine for each platform.
3. It reads the change, and lists the happy path and the edge cases to test. You decide what goes on that list.
4. It runs the tests for your stack.
5. It leaves one comment on the pull request with before and after proof, and can tell people in Slack or Linear.

In a [factory](/docs/factory/), a second agent fixes the regressions that the tests find. The two hand the task back and forth until the pull request is ready to merge.

## You stay in charge

- New tests and QA reports go to a person for review.
- Choose the flows and the devices that Ren tests.
- Set how many times each agent can run on a task, and how many handoffs a task gets. At a limit, the task stops under **Needs review**.
- Ren never gives the real value of a [secret](/docs/credentials/) to an agent. It adds the value to a request on the way out, and only for the websites you list.
