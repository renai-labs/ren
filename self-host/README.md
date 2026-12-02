# Self-hosted Ren

A self-hosted Ren runs on one machine of your own, with Docker and your own model keys.

Self-hosting is a preview. It is made for one machine and one organization. You pay your model providers directly.

A self-hosted Ren gets community support. Ask your questions in the self-hosting channel of [Ren's Discord](https://discord.gg/JwUnbrvNmR).

## Before you start

You need:

- A Linux machine or a Mac with 4 CPUs, 8 GB of memory and 30 GB of free disk.
- Docker with Compose v2. On Linux, the installer adds Docker when it is missing. On a Mac, install [Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/) first.
- A model key, which is an API key from Anthropic, OpenAI or OpenRouter.
- For HTTPS, a domain with a DNS record that points at the machine, and inbound ports 80 and 443 open.

On AWS, use a `t3.xlarge` or larger. On Google Cloud, use an `e2-standard-4` or larger. Use Ubuntu 24.04, and allow inbound TCP 22, 80 and 443.

Use a machine that runs nothing else. [Security](#security) gives the reason.

Ren starts one container for each brain, the process that runs an agent. Ren does not pause an idle brain, so each brain keeps its memory. Add memory when many spaces work at the same time.

## Install

1. Run the installer on the machine.

   ```sh
   curl -fsSL https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh | sh
   ```

   The installer puts Ren's files in `~/ren`, then starts `setup.sh`.

2. Answer the three questions of `setup.sh`.

   - The domain that points at this machine. Leave it empty to use `http://localhost:8080`.
   - Your email and a password of 8 characters or more, for the first account.
   - One model key. `setup.sh` reads the provider from the start of the key.

3. Wait until `setup.sh` prints the address. It makes `.env` with new secrets, pulls the images, starts Ren and makes your account.

   ```text
   Ren runs at https://ren.example.com. Sign in as ada@example.com.
   ```

4. Open that address and sign in.

`setup.sh` first checks Docker, memory, disk and ports. It stops before it changes anything if Docker has less than 4 GiB of memory or 10 GiB of free disk. To run only the checks, use `./setup.sh --check`.

If the installer added Docker, your user is not in the `docker` group. Use `sudo` for the commands on this page, or [add your user to the group](https://docs.docker.com/engine/install/linux-postinstall/).

### Install without questions

Set the four answers as variables.

```sh
curl -fsSL https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh |
  REN_DOMAIN=ren.example.com \
  REN_OWNER_EMAIL=ada@example.com \
  REN_OWNER_PASSWORD='correct-horse-battery' \
  REN_MODEL_KEY=sk-ant-your-key \
  sh
```

Without a terminal, `setup.sh` cannot ask a question, so it needs all four variables. An install without a terminal thus needs a domain.

### Run Ren from source

To run Ren with your own changes, build the images on the machine. The build needs [Bun](https://bun.sh) and Node.js 22.

```sh
git clone https://github.com/renai-labs/ren && cd ren/self-host
./setup.sh --build
```

Ren's files are then in `ren/self-host`, not in `~/ren`.

## Check that Ren runs

Run each `docker compose` command on this page from `~/ren`.

```sh
cd ~/ren
docker compose ps
curl http://localhost:8080/health
```

`/health` answers with `"status":"ok"` and the version of Ren. With a domain, use `https://<domain>/health`.

## Add people

Invite people from **Settings → Members**, as [Members](https://useren.ai/docs/members/) describes. Ren sends no email until you [set up email](#email). Until then, each email goes to the log of `server`.

```sh
docker compose logs server | grep -A8 "Email to"
```

Copy the link or the code from the log, and give it to the person.

## Security

| What is true                                                                                                                                                                                     | What to do                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `server` holds the Docker socket, which [gives root on the machine](https://docs.docker.com/engine/security/protect-access/).                                                                    | Run Ren on a machine that runs nothing else.                           |
| Sign-up is open. A person who can open Ren's address can make an account and an organization. Each organization uses your model keys.                                                            | Let only your people reach the address, with a VPN or a firewall rule. |
| Without a domain, Ren serves plain HTTP on port 8080 of every network interface. Ports that Docker publishes [bypass `ufw`](https://docs.docker.com/engine/network/packet-filtering-firewalls/). | Block ports 8080 and 8443 in your cloud firewall, or set a domain.     |
| `.env` holds every secret. Without `ENVELOPE_KEYS`, Ren cannot open the secrets and app accounts it stored.                                                                                      | Keep a copy of `.env` in a different location.                         |

A new account needs a code from its email. Until you set up email, that code is only in the log of `server`.

The code of an agent runs in a brain container. That container joins only the `ren-sandbox` network, which has no route out. The `egress` proxy is its only path to the internet, Ren, LiteLLM and RustFS. A brain cannot reach Postgres, your local network or the metadata address of your cloud.

Model keys stay in LiteLLM. A brain holds only a placeholder, and `egress` puts the real key into each request.

The Compose file sets no telemetry target. As a result, Ren's server, app and brains send no usage data to Ren.

## Change the setup

`~/ren` holds three files that you edit. The installer keeps them when you update.

| File                | What it sets                                           | After a change                          |
| ------------------- | ------------------------------------------------------ | --------------------------------------- |
| `.env`              | The address, model keys, email and secrets             | `docker compose up -d`                  |
| `litellm.yaml`      | The list of models                                     | `docker compose restart litellm server` |
| `ren-settings.json` | The default model, instructions and permissions of Ren | `./setup.sh`                            |

`docker compose restart` [does not read `.env` again](https://docs.docker.com/reference/cli/docker/compose/restart/). After a change to `.env`, always run `docker compose up -d`.

### A domain with HTTPS

1. Point the DNS record of the domain at the machine.
2. Set these four values in `.env`.

   ```sh
   REN_ADDRESS=ren.example.com
   REN_PUBLIC_URL=https://ren.example.com
   REN_PORT=80
   REN_HTTPS_PORT=443
   ```

3. Run `docker compose up -d`.

Caddy, the web server in `web`, [gets the certificate](https://caddyserver.com/docs/automatic-https) and renews it. Ports 80 and 443 must be open to the internet for that.

### Email

Ren sends email through [Postmark](https://postmarkapp.com/developer/api/overview). Set the two values in `.env`, then run `docker compose up -d`.

```sh
POSTMARK_SERVER_TOKEN=your-server-token
EMAIL_FROM=Ren <ren@example.com>
```

Sign-up rejects an email domain that has no mail server. On a private network, set `SIGNUP_MX_CHECK=false`.

### Models

`litellm.yaml` lists the models, and each model reads the key of its provider from `.env`. A model with an empty key stays in the list and fails when an agent uses it.

To use a second provider, set `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `OPENROUTER_API_KEY` in `.env`. Then run `docker compose up -d`.

To add a model, copy an entry in `litellm.yaml` and change it. Then run `docker compose restart litellm server`, because the server reads the list only when it starts.

```yaml
- model_name: claude-haiku-5-5
  litellm_params:
    model: anthropic/claude-haiku-5-5
    api_key: os.environ/ANTHROPIC_API_KEY
  model_info:
    ren:
      name: Claude Haiku 5.5
      protocol: anthropic-messages
      context: 1000000
      output: 128000
      efforts: [low, medium, high, xhigh, max]
      input: [text, image, pdf]
```

`model_name` is the id that agents use. [LiteLLM's documentation](https://docs.litellm.ai/docs/proxy/configs) explains `litellm_params`. `model_info.ren` holds what Ren needs to know about the model.

| Field      | Value                                                                           |
| ---------- | ------------------------------------------------------------------------------- |
| `name`     | The name in the model picker                                                    |
| `protocol` | `anthropic-messages`, `openai-responses` or `openai-chat`, which is the default |
| `context`  | The context window, in tokens. Set it together with `output`.                   |
| `output`   | The maximum output, in tokens. Set it together with `context`.                  |
| `efforts`  | The thinking levels, as the provider names them                                 |
| `input`    | `text`, `image`, `pdf`, `audio` or `video`. The default is `text`.              |

The default model is `claude-sonnet-5-5`. If you have no Anthropic key, change `modelId` in `ren-settings.json` to a model of your provider. Then run `./setup.sh`.

### Sign in with Google

Google sign-in is off until you set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`. In the Google OAuth client, add `https://<domain>/auth/callback/google` as a redirect URI. Then run `docker compose up -d`.

## Update

1. [Back up](#back-up) Ren. The server changes the database when it starts, and Ren has no command that reverses the change.

2. Run the installer again.

   ```sh
   curl -fsSL https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh | sh
   ```

3. [Check that Ren runs](#check-that-ren-runs).

The installer gets the newest release, and writes its tag to `REN_VERSION` in `.env`. Ren stays on that release until you run the installer again. To install one release, name its tag.

```sh
curl -fsSL https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh | REN_REF=v1.2.3 sh
```

The installer replaces `docker-compose.yml` and `egress.yaml`, so make your changes to these two files again. It keeps your `litellm.yaml`, so add the models of a new release to that file yourself.

## Back up

| Data                   | Where it is                                          |
| ---------------------- | ---------------------------------------------------- |
| Secrets and your setup | `~/ren/.env`, `litellm.yaml` and `ren-settings.json` |
| The database           | The Docker volume `ren-self-host_postgres`           |
| The files of drives    | The Docker volume `ren-self-host_rustfs`             |
| The files of a brain   | The file system of its container, not a volume       |

1. Copy `.env`, `litellm.yaml` and `ren-settings.json` to a different location.

2. Dump the database with [`pg_dump`](https://www.postgresql.org/docs/16/app-pgdump.html).

   ```sh
   docker compose exec -T postgres pg_dump -U ren -d ren --format=custom > ren-database.dump
   ```

3. Archive the volume of the drives, as [Docker's documentation](https://docs.docker.com/engine/storage/volumes/) shows.

   ```sh
   docker run --rm -v ren-self-host_rustfs:/data:ro -v "$PWD":/backup alpine:3.22 \
     tar czf /backup/ren-drives.tar.gz -C /data .
   ```

A backup is of use only with the `.env` of the same install. `ENVELOPE_KEYS` in that file opens the secrets in the database.

## What runs

`docker-compose.yml` runs six services. The server then starts the brain containers through the Docker socket.

```
browser ──HTTP :8080──▶ web (Caddy) ──/app/──▶ the app's files
                                    ──other──▶ server :4100 ──▶ postgres, rustfs
                                                     │
                                                     └──docker run──▶ one container per brain
                                                                         │
                                         every connection, HTTPS_PROXY ──┘
                                                     ▼
                                                  egress ──▶ server, litellm, rustfs, internet
```

| Service    | What it does                                                                 |
| ---------- | ---------------------------------------------------------------------------- |
| `web`      | Caddy. Serves the app, and sends every other request to `server`.            |
| `server`   | Ren's API. Starts each brain as a container of the `ren-machine` image.      |
| `egress`   | The only path out of a brain container. It puts the real keys into requests. |
| `litellm`  | Calls the models of `litellm.yaml` with your keys.                           |
| `postgres` | Ren's database.                                                              |
| `rustfs`   | Storage for drives.                                                          |

## Not in a self-hosted Ren

| Part                                        | Status                                                 |
| ------------------------------------------- | ------------------------------------------------------ |
| Billing and credits                         | Ren Cloud only. You pay your model providers directly. |
| Connecting a Claude or ChatGPT subscription | Ren Cloud only. Use API keys in `.env`.                |
| Managed apps                                | Ren Cloud only.                                        |
| Slack and GitHub                            | Not available yet.                                     |
| Pausing idle brains                         | Not built.                                             |

## Troubleshooting

| Problem                               | What to do                                                                                            |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| A chat gets no answer                 | Read `docker compose logs server`. Then read the log of the brain with `docker logs ren-brn_<id>-1`.  |
| A request from an agent fails         | Read `docker compose logs egress`. Each request is one line, with the action that `egress` took.      |
| A model fails when an agent uses it   | Set the key of its provider in `.env`. Then run `docker compose up -d`.                               |
| The network `172.31.200.0/24` clashes | Change the network in `docker-compose.yml` and the deny list in `egress.yaml`. Then run `./setup.sh`. |

## Uninstall

CAUTION: [Back up](#back-up) first if you want to keep the data. These commands delete the database, the drives and every brain.

```sh
cd ~/ren
docker rm --force $(docker ps --all --quiet --filter label=ren.owner=ren-self-host)
docker compose down --volumes
```

The first command removes the brain containers, which Compose does not know. The second command removes the services, the networks and the volumes. Then delete `~/ren`.
