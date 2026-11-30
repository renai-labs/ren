---
title: Review pull requests
summary: "Ren reviews every pull request in GitHub, comments on the lines that matter with fixes you can commit, and approves once they’re addressed."
order: 1
link: Explore reviews
embed:
  src: pr-reviews.html
  query: "embed=.media&has=G2&bd=uc1"
faq:
  - question: Can AI review pull requests?
    answer: "Yes. Ren reads the change in your repository, comments on the lines that need work and suggests fixes you can commit."
  - question: Which pull requests does Ren review?
    answer: "Each one, when it is opened or marked ready for review. Ren skips drafts, new pushes and pull requests that a bot opened. To get another review after a push, mention @renagent on the pull request."
  - question: Can Ren change the code itself?
    answer: "Yes. Mention @renagent in a review comment and say what to change. Ren pushes a commit and replies to that comment."
  - question: Can I change what Ren looks for?
    answer: "Yes. A review follows the instructions of the agent that answers on the repository, after the organization's and the space's. Write there what a good change looks like in your codebase."
  - question: Which models does Ren use?
    answer: "The ones you pick. Use models from Anthropic, OpenAI or Google, on your own Claude or ChatGPT plan or with Ren credits."
  - question: How long does setup take?
    answer: "A few minutes. Send useren.ai/onboard to your coding agent. It sets Ren up from your repository, and asks before it changes anything."
---

Ren reviews a pull request when you open it, or when you mark it ready for review. It reads the change in your repository, comments on the lines that need work, and suggests the fix next to each one.

## What you hand off

| Hand off             | What Ren does                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| The first review     | Reviews each pull request as soon as it is ready, so your reviewers start from its comments                   |
| Small fixes          | Suggests the change on the line, ready to commit. Mention `@renagent` in a review comment, and Ren pushes it  |
| Work by other agents | In a [factory](/docs/factory/), a reviewer agent checks what the build agent did, and sends it back to change |

## How it works

1. Connect GitHub, choose the repositories Ren can see, and link each one to a space.
2. Turn on **Review pull requests when ready** for the repository.
3. Open a pull request. Ren reviews it and comments on the lines.
4. Commit a suggestion, or reply with `@renagent` to ask for a change.

[GitHub](/docs/channels/github/) in the docs covers each step.

## You stay in charge

- Ren reviews the repositories you choose, and no others.
- It skips drafts and pull requests that a bot opened.
- A [permission](/docs/permissions/) rule can ask before every `git push`, or deny it.
- In a factory, set how many times the reviewer can send work back, from 1 to 10. At the limit, the task goes to a person under **Needs review**, or to the agent you name.
