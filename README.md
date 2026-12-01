<p align="center">
  <a href="https://useren.ai">
    <img src="packages/site/public/ren_logo_dark.svg" alt="Ren logo" width="72">
  </a>
</p>
<p align="center"><strong>Build your agent factory.</strong></p>
<p align="center">
  Define agents, chain them into workflows your team shares, and follow each agent's work step by step.
</p>
<p align="center">
  <a href="https://useren.ai/docs">Docs</a> ·
  <a href="https://useren.ai/docs/quickstart">Quickstart</a> ·
  <a href="#self-host">Self-host</a> ·
  <a href="https://github.com/renai-labs/ren/issues/new/choose">Report an issue</a>
</p>

<picture>
  <source srcset="packages/site/src/assets/docs/chats/activity.dark.png" media="(prefers-color-scheme: dark)">
  <img src="packages/site/src/assets/docs/chats/activity.png" alt="A chat in the Engineering space, with Ren's steps in the Activity panel">
</picture>

---

Ren is in beta.

### How Ren is organized

| Level                                                | What it is                                                                         |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [Organization](https://useren.ai/docs/organization/) | Your company. It holds members, billing and the settings every space shares.       |
| [Space](https://useren.ai/docs/spaces/)              | Where a team or client works. Each person also gets a private space.               |
| [Agent](https://useren.ai/docs/agents/)              | A specialized worker in a space, with its own model, instructions and permissions. |
| [Tasks](https://useren.ai/docs/tasks/)               | Work that people and agents share, from backlog to review.                         |

Agents hand tasks to each other in a [factory](https://useren.ai/docs/factory/), run on [schedules and events](https://useren.ai/docs/automations/), build [sites](https://useren.ai/docs/artifacts/) at their own links, and use [350+ apps](https://useren.ai/docs/apps/).

### Use from anywhere

| Client                                            | How                                                 |
| ------------------------------------------------- | --------------------------------------------------- |
| [App](https://useren.ai/docs/chats/)              | Chat, track tasks and set up agents in your browser |
| [Slack](https://useren.ai/docs/channels/slack/)   | Mention Ren in a channel or send it a DM            |
| [GitHub](https://useren.ai/docs/channels/github/) | Mention Ren on a pull request or an issue           |
| [Ren MCP](https://useren.ai/docs/ren-mcp/)        | Use Ren from your current AI tools                  |
| [CLI](https://useren.ai/docs/developers/cli/)     | `curl -fsSL https://useren.ai/install \| bash`      |
| [Mobile](https://useren.ai/docs/mobile/) (beta)   | Chats, tasks and Drive on iOS and Android           |

### Get started

**Ren Cloud.** Create an account at [useren.ai](https://useren.ai), then follow the [quickstart](https://useren.ai/docs/quickstart).

<a id="self-host"></a>
**Self-host** (preview). Run Ren on one machine with Docker. You bring the model keys.

```bash
git clone https://github.com/renai-labs/ren && cd ren/self-host
./setup.sh   # asks for a model key and your email, then starts Ren at http://localhost:8080
```

A self-hosted Ren has chats, tasks, agents, factories, automations and drives. It does not have billing, managed apps, or Slack and GitHub until you add your own apps. See [self-host/README.md](self-host/README.md).

### Documentation

[useren.ai/docs](https://useren.ai/docs) has guides for every part of Ren.

### Contributing

Ren does not accept outside contributions. Only collaborators can open pull requests and merge to `main`.

To report a bug or request a feature, [open an issue](https://github.com/renai-labs/ren/issues/new/choose).

---

**Talk to us** [Book a demo](https://calendly.com/shrey-renai/30min) | [useren.ai](https://useren.ai)
