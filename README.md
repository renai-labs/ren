<p align="center">
  <a href="https://useren.ai">
    <img src="packages/site/public/ren_logo_dark.svg" alt="Ren" width="72">
  </a>
</p>
<h1 align="center">Ren</h1>
<p align="center">Define agents, chain them into workflows your team shares, and follow each step they take.</p>
<p align="center">
  <a href="https://useren.ai/docs">Docs</a> ·
  <a href="https://useren.ai/docs/quickstart">Quickstart</a> ·
  <a href="#self-hosting">Self-hosting</a> ·
  <a href="https://github.com/renai-labs/ren/issues/new/choose">Report an issue</a>
</p>

<picture>
  <source srcset="packages/site/src/assets/docs/chats/activity.dark.png" media="(prefers-color-scheme: dark)">
  <img src="packages/site/src/assets/docs/chats/activity.png" alt="A chat in the Engineering space, with Ren's steps in the Activity panel">
</picture>

Ren is in beta.

## What Ren does

You chat with Ren or give it a task. Each chat runs on its own machine, where the agent works in your repositories, runs commands and uses the apps and credentials you connected. The Activity panel shows each step it takes. [Usage](https://useren.ai/docs/usage/) shows what each space, member, agent and model spent.

A [factory](https://useren.ai/docs/factory/) chains the agents of a space, so a task moves from one agent to the next without you. You set which agent can pass to which, how many handoffs a task gets, and when a person decides.

| Part                                                 | What it is                                                                         |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [Organization](https://useren.ai/docs/organization/) | Your company. It holds members, billing and the settings every space shares.       |
| [Space](https://useren.ai/docs/spaces/)              | Where a team or client works. Each person also gets a private space.               |
| [Agent](https://useren.ai/docs/agents/)              | A specialized worker in a space, with its own model, instructions and permissions. |
| [Tasks](https://useren.ai/docs/tasks/)               | Work that people and agents share, from backlog to review.                         |
| [Factory](https://useren.ai/docs/factory/)           | The agents of a space, chained so they hand tasks to each other.                   |
| [Automations](https://useren.ai/docs/automations/)   | Chats that start on a schedule or on an event from outside.                        |
| [Artifacts](https://useren.ai/docs/artifacts/)       | Sites that agents build and keep up to date, each at its own link.                 |
| [Drive](https://useren.ai/docs/drive/)               | Files your team and Ren share: one drive for the organization, one per space.      |

<picture>
  <source srcset="packages/site/src/assets/docs/factory/flow.dark.png" media="(prefers-color-scheme: dark)">
  <img src="packages/site/src/assets/docs/factory/flow.png" alt="The factory of the Engineering space: triager, planner, fixer, reviewer, qa and release-watcher, with handoffs back to the fixer">
</picture>

## Where you use it

| Client                                            | How                                            |
| ------------------------------------------------- | ---------------------------------------------- |
| [Web app](https://useren.ai/docs/chats/)          | Chats, tasks, agents and settings              |
| [Slack](https://useren.ai/docs/channels/slack/)   | Mention Ren in a channel or send it a DM       |
| [GitHub](https://useren.ai/docs/channels/github/) | Mention Ren on a pull request or an issue      |
| [Ren MCP](https://useren.ai/docs/ren-mcp/)        | Use Ren from your current AI tools             |
| [CLI](https://useren.ai/docs/developers/cli/)     | `curl -fsSL https://useren.ai/install \| bash` |
| [Mobile](https://useren.ai/docs/mobile/) (beta)   | Chats, tasks and Drive on iOS and Android      |

## Get started

**Ren Cloud.** Sign up at [useren.ai](https://useren.ai) and follow the [quickstart](https://useren.ai/docs/quickstart). Nothing to install.

**Self-hosted.** Run Ren on your own machine with your own model keys. See below.

## Self-hosting

A self-hosted Ren runs on one machine with Docker. It is a preview: one machine, for one team.

### Requirements

- Linux or macOS, 4 CPUs, 8 GB of memory, 30 GB of free disk. On Linux the installer adds Docker; on a Mac, install [Docker Desktop](https://docs.docker.com/desktop/) first.
- An API key from Anthropic, OpenAI or OpenRouter.
- For HTTPS: a domain with a DNS record that points at the machine, and ports 80 and 443 open.

### Install

```bash
curl -fsSL https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh | sh
```

The installer downloads Ren's files to `~/ren` and runs `setup.sh`, which:

1. Checks Docker's memory and disk, and the ports.
2. Asks for a domain, your email and a password, and a model key. With no domain, Ren runs at `http://localhost:8080`.
3. Writes `.env` with new secrets, pulls Ren's images and starts Ren.
4. Makes your account and prints the address to sign in at.

It takes a few minutes. To run it with no questions, for example from a VM's startup script, set `REN_DOMAIN`, `REN_MODEL_KEY`, `REN_OWNER_EMAIL` and `REN_OWNER_PASSWORD`.

### On AWS or Google Cloud

|                | AWS                             | Google Cloud                                   |
| -------------- | ------------------------------- | ---------------------------------------------- |
| Machine        | EC2 `t3.xlarge` (4 vCPU, 16 GB) | Compute Engine `e2-standard-4` (4 vCPU, 16 GB) |
| Image and disk | Ubuntu 24.04, 30 GB gp3         | Ubuntu 24.04, 30 GB balanced                   |
| Inbound ports  | Security group: TCP 22, 80, 443 | Firewall rule: TCP 22, 80, 443                 |
| Address        | Elastic IP                      | Static external IP                             |

Point your domain's A record at the address, connect with SSH and run the install command.

### Update

Run the install command again, or `./setup.sh` in `~/ren`. It pulls the newest images and keeps `.env`, `litellm.yaml` and `ren-settings.json`. To stay on one version, set `REN_VERSION` in `.env` to a commit hash of `main`.

### What is different from Ren Cloud

| Part                                       | Self-hosted                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| Models                                     | The models in `litellm.yaml`, on your keys. You pay the providers.        |
| Billing, credits, Claude and ChatGPT plans | Not available                                                             |
| [Apps](https://useren.ai/docs/apps/)       | Not available                                                             |
| Slack and GitHub                           | Not available yet                                                         |
| Sign in with Google                        | Off until you set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` |
| Email                                      | Written to the server's log until you set a Postmark token in `.env`      |
| Idle machines                              | Keep running                                                              |

### Security

- Each chat's machine is a Docker container with no route out. All its traffic goes through Ren's egress proxy, which blocks Postgres, your private network and cloud metadata addresses.
- Model keys stay in LiteLLM. A machine holds only a placeholder, and the egress adds the real key.
- Ren's server controls Docker on the host. Use a machine that runs nothing else.
- `.env` holds every secret. Back it up: without `ENVELOPE_KEYS`, Ren cannot read the credentials it stored.

[self-host/README.md](self-host/README.md) covers what runs, models, email, building from a checkout and troubleshooting.

## Development

Ren is TypeScript on [Bun](https://bun.sh), with [Effect](https://effect.website) on the server, Postgres, and React for the web app. Each chat's agent runs [OpenCode](https://opencode.ai).

```bash
bun install
cp .env.example .env
docker compose up -d   # Postgres and the other local services
bun run dev            # API at http://localhost:4000
bun run dev:app        # web app at http://localhost:5173
```

| Path                | What it holds                                          |
| ------------------- | ------------------------------------------------------ |
| `packages/app`      | The web app                                            |
| `packages/mobile`   | The iOS and Android app (Expo)                         |
| `packages/server`   | The HTTP API                                           |
| `packages/core`     | Ren's logic: spaces, agents, tasks, machines, models   |
| `packages/db`       | The database schema and migrations                     |
| `packages/cell`     | The brain: runs a chat's agent and serves the Chat API |
| `packages/executor` | Runs on each machine and executes the agent's tools    |
| `packages/cli`      | The `ren` CLI                                          |
| `packages/site`     | useren.ai and the docs                                 |
| `repos/iron-proxy`  | The egress proxy, in Go                                |
| `self-host`         | The self-hosted setup                                  |

[CONTRIBUTING.md](CONTRIBUTING.md) lists every command, and [AGENTS.md](AGENTS.md) the rules for the code.

## Contributing

Ren does not accept outside contributions. Only collaborators can open pull requests and merge to `main`.

To report a bug or request a feature, [open an issue](https://github.com/renai-labs/ren/issues/new/choose).
