const DOCS = "/docs/developers/iac"

interface Block {
  code: string
  note?: string
  href?: string
}

export const OPEN = "spaces/engineering/space.yaml"

export const FILES: { path: string; blocks: Block[] }[] = [
  {
    path: "org.yaml",
    blocks: [
      {
        code: `settings:
  steps: 150`,
        note: "The same settings work for the organization, a space and an agent. A chat starts from the organization's, then adds its space's, then its agent's.",
        href: `${DOCS}/organization/#how-levels-combine`,
      },
      {
        code: `  permissions:
    - action: shell
      resource: git push *
      effect: ask
    - action: edit
      resource: "*.env"
      effect: deny`,
        note: "A rule has an action, a resource pattern and an effect of ask or deny. This one asks before every git push and never lets agents edit .env files.",
        href: `${DOCS}/organization/#permissions`,
      },
      {
        code: `  references:
    - alias: example-app
      repository: https://github.com/acme/example-app
      description: The Acme web app, its API and its tests.`,
        note: "Repositories that chats read. Ren reads the description to decide which repository a request is about.",
        href: `${DOCS}/organization/#references`,
      },
    ],
  },
  {
    path: "environments.yaml",
    blocks: [
      {
        code: `Node build:
  description: Node 22 with the GitHub CLI.
  provider: e2b`,
        note: "The key is the machine's name. Under it, say which provider runs the machine and how to configure it.",
        href: `${DOCS}/machines/#declare-a-machine`,
      },
      {
        code: `  config:
    cpuCount: 4
    memoryMiB: 4096
    packages:
      apt: [gh]
      npm: [pnpm]
    buildCommands:
      - corepack enable`,
        note: "The provider's settings, such as size, packages and build commands. Ren builds an image for each new machine, and again whenever its config changes.",
        href: `${DOCS}/machines/#builds`,
      },
      {
        code: `  networking:
    type: limited
    allowPackageManagers: true
    allowMcpServers: true
    allowedHosts:
      - github.com
      - "*.githubusercontent.com"`,
        note: "A machine can reach any host unless you limit it. A limited machine can always reach the hosts that the space's secrets are for.",
        href: `${DOCS}/machines/#network-access`,
      },
    ],
  },
  {
    path: "deploy.yaml",
    blocks: [
      {
        code: `organization: acme`,
        note: "Ties the spec to one real organization. Plan, apply and pull check that you're signed in to it, so you can't apply the spec to the wrong one.",
        href: `${DOCS}/configuration/#deployyaml`,
      },
      {
        code: `spaces:
  engineering:
    channels:
      example-app:
        kind: github
        repository: acme/example-app`,
        note: "Binds each channel's slug to the Slack channel or GitHub repository behind it.",
        href: `${DOCS}/channels/#add-a-channel`,
      },
    ],
  },
  {
    path: OPEN,
    blocks: [
      {
        code: `name: Engineering
description: Plans, builds and reviews the Acme example app.`,
        note: "Each shared space is a folder in spaces. The folder's name is the space's slug, and space.yaml describes it.",
        href: `${DOCS}/spaces/`,
      },
      {
        code: `settings:
  permissions:
    - action: shell
      resource: rm -rf *
      effect: deny`,
        note: "Permission rules from the organization, the space and the agent all apply, and the strictest wins.",
        href: `${DOCS}/organization/#how-levels-combine`,
      },
      {
        code: `factory:
  maxHandoffs: 20
  agents:`,
        note: "A space's factory lists its agents, who each one can hand a task to, and how far a task can go before a person has to decide.",
        href: `${DOCS}/factory/`,
      },
      {
        code: `    - agent: planner
      to:
        - agent: implementer
          start: new`,
        note: "The planner hands each task to the implementer, which starts it in a new chat from the plan.",
        href: `${DOCS}/factory/#start-new-or-continue`,
      },
      {
        code: `    - agent: implementer
      maxRuns: 5
      to:
        - agent: reviewer`,
        note: "Limits keep agents from passing a task back and forth forever. When a task hits one, it stops and goes to a person under Needs review.",
        href: `${DOCS}/factory/#limits-and-fallback`,
      },
      {
        code: `    - agent: reviewer
      to:
        - agent: implementer
          max: 3
          else: tester
          start: continue
        - agent: tester`,
        note: "The reviewer sends the task back to the implementer up to 3 times, and the fourth time the tester gets it.",
        href: `${DOCS}/factory/#limits-and-fallback`,
      },
      {
        code: `    - agent: tester
      finish: true
      to:
        - agent: implementer
          max: 2`,
        note: "The tester finishes the task, or sends it back. A finished task waits for a person or for its pull request to merge.",
        href: `${DOCS}/factory/#routes-and-finishing`,
      },
    ],
  },
  {
    path: "spaces/engineering/instructions.md",
    blocks: [
      {
        code: `- Work in the example-app repository unless the request names another.
- Write a test first for every bug fix.
- Open a pull request for every change.`,
        note: "Ren uses this text exactly as you write it. A chat gets the organization's instructions, then its space's, then its agent's.",
        href: `${DOCS}/instructions-memory/#instructions`,
      },
    ],
  },
  {
    path: "spaces/engineering/schedules.yaml",
    blocks: [
      {
        code: `weekly-triage:
  agent: planner
  cron: "0 9 * * 1"
  timeZone: America/New_York
  message: Review the open issues of acme/example-app and plan next week.`,
        note: "The planner plans the week every Monday at 9:00 in New York. Each run starts a new chat in Engineering with the message.",
        href: `${DOCS}/automations/#add-a-schedule`,
      },
      {
        code: `nightly-tests:
  name: Nightly tests
  agent: tester
  cron: "30 2 * * *"
  timeZone: UTC
  message: Run the full test suite of acme/example-app and report failures.
  until: "2027-03-31T23:59:00Z"
  enabled: false`,
        note: "This schedule runs the tests every night until the end of March 2027, and is paused for now.",
        href: `${DOCS}/automations/#schedules`,
      },
    ],
  },
  {
    path: "spaces/engineering/webhooks.yaml",
    blocks: [
      {
        code: `alerts:
  name: Production alerts
  agent: planner
  message: Triage this alert and open a task if it needs a fix.`,
        note: "A custom webhook has its own message and rules. This one has the planner triage alerts from a monitoring service.",
        href: `${DOCS}/automations/#custom-webhooks`,
      },
      {
        code: `  signature:
    kind: hmac
    header: x-signature
    encoding: hex
    prefix: sha256=`,
        note: "How Ren checks that a request really comes from the sender. A spec never holds secrets: you set the signing secret with the CLI or in the app.",
        href: `${DOCS}/automations/#listening-and-live`,
      },
      {
        code: `  filter: body.kind == "alert"
  eventId: headers["x-delivery-id"]
  threadKey: body.alert.id
  title: body.alert.title`,
        note: "Rules are CEL expressions that read the request. Requests with the same threadKey continue one chat, and Ren ignores an eventId it has already seen.",
        href: `${DOCS}/automations/#custom-webhooks`,
      },
    ],
  },
  {
    path: "spaces/engineering/channels.yaml",
    blocks: [
      {
        code: `example-app:
  kind: github
  purpose: Issues and pull requests of acme/example-app
  agent: reviewer`,
        note: "A channel connects a Slack channel or a GitHub repository to a space. Here a mention of @renagent in acme/example-app starts a chat with the reviewer.",
        href: `${DOCS}/channels/#add-a-channel`,
      },
      {
        code: `  triggers:
    pull_request_ready:
      prompt: Review this pull request against its task.`,
        note: "A trigger runs the agent without a mention. This one runs when a pull request is opened or marked ready for review.",
        href: `${DOCS}/channels/#triggers`,
      },
    ],
  },
  {
    path: "spaces/engineering/agents/planner/agent.yaml",
    blocks: [
      {
        code: `description: Breaks a request into small tasks.`,
        note: "Each agent is a folder in agents of the space that owns it. The folder's name is the agent's name.",
        href: `${DOCS}/agents/#declare-an-agent`,
      },
    ],
  },
  {
    path: "spaces/engineering/agents/planner/instructions.md",
    blocks: [
      {
        code: `Split each request into tasks that one pull request can close.
Name the files each task changes.`,
        note: "The agent's instructions add to the organization's and the space's.",
        href: `${DOCS}/instructions-memory/#instructions`,
      },
    ],
  },
  {
    path: "spaces/engineering/agents/implementer/agent.yaml",
    blocks: [
      {
        code: `description: Writes the code for one task and opens a pull request.
settings:
  steps: 300`,
        note: "This agent gets more steps: the limit on model calls in one run. The agent's value wins over the space's and the organization's.",
        href: `${DOCS}/agents/#fields`,
      },
      {
        code: `  permissions:
    - action: shell
      resource: git push --force*
      effect: deny`,
        note: "It can never force-push. The rules of the organization and the space still apply, and the strictest wins.",
        href: `${DOCS}/organization/#how-levels-combine`,
      },
      {
        code: `  references:
    - alias: example-app
      repository: https://github.com/acme/example-app
      branch: develop
      description: The Acme web app, its API and its tests.`,
        note: "It reads the example app's develop branch. When two references use the same alias, the agent's wins.",
        href: `${DOCS}/organization/#references`,
      },
    ],
  },
  {
    path: "spaces/engineering/agents/reviewer/agent.yaml",
    blocks: [{ code: `description: Reviews a pull request against its task.` }],
  },
  {
    path: "spaces/engineering/agents/tester/agent.yaml",
    blocks: [{ code: `description: Runs the test suite on a pull request and reports failures.` }],
  },
  {
    path: "spaces/engineering/apps/engineering-tools/app.yaml",
    blocks: [
      {
        code: `name: Engineering tools
description: Review and release tools for acme/example-app.`,
        note: "A custom app packages the tools you give your agents: MCP servers, skills, the secrets they need and the webhooks they offer.",
        href: `${DOCS}/apps/#declare-an-app`,
      },
      {
        code: `requiredCredentials:
  - kind: env
    name: DEPLOY_TOKEN
    description: A token for the deploy API.`,
        note: "The spec never holds a secret's value. It only names the secrets the app needs, and each profile gets its own values.",
        href: `${DOCS}/apps/#secrets`,
      },
    ],
  },
  {
    path: "spaces/engineering/apps/engineering-tools/mcps.yaml",
    blocks: [
      {
        code: `docs:
  name: Docs
  description: Searches the acme engineering docs.
  transport:
    type: remote
    url: https://docs.acme.example/mcp`,
        note: "Where the MCP server runs. A remote server is at an https address, and a local server runs on the space's machine from a command.",
        href: `${DOCS}/apps/#mcp-servers`,
      },
      {
        code: `  auth:
    type: bearer
    credential: bearerToken
  requiredCredentials:
    - kind: secret
      name: bearerToken`,
        note: "What each profile supplies so Ren can sign in to the server. Here it's a secret, sent as a bearer token.",
        href: `${DOCS}/apps/#mcp-servers`,
      },
    ],
  },
  {
    path: "spaces/engineering/apps/engineering-tools/skills/code-review/SKILL.md",
    blocks: [
      {
        code: `---
name: code-review
description: Reviews a pull request of acme/example-app against Acme's review rules.
---`,
        note: "Each skill is a folder under skills. Its name must match the folder's name.",
        href: `${DOCS}/apps/#skill-files`,
      },
      {
        code: `
Read the diff, then check it against references/rules.md.`,
      },
    ],
  },
]
