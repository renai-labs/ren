# Self-hosted Ren

Run Ren on one machine with Docker. You bring the model keys. This is a preview: one machine, for one team. The server controls Docker on that machine.

The full guide is [Self-hosting](https://useren.ai/docs/developers/self-hosting/) in Ren's docs.

## Requirements

- A Linux machine or a Mac with 4 CPUs, 8 GB of memory and 30 GB of free disk. On Linux, the installer adds Docker. On a Mac, install Docker Desktop first.
- At least one model key: Anthropic, OpenAI or OpenRouter.
- For HTTPS: a domain whose DNS record points at the machine, and ports 80 and 443 open.

On AWS, a `t3.xlarge` or larger with Ubuntu 24.04 and a 30 GB disk; allow inbound TCP 22, 80 and 443. On Google Cloud, follow [Google Cloud](https://useren.ai/docs/developers/self-hosting/#google-cloud).

## Start

```bash
curl -fsSL https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh | sh
```

The installer asks where Ren runs:

| Choice                | What it does                                                           |
| --------------------- | ---------------------------------------------------------------------- |
| This machine          | Puts Ren's files in `~/ren` and runs Ren with Docker. Linux or a Mac.  |
| A new Google Cloud VM | Makes the VM with your `gcloud` CLI, then installs Ren on it over SSH. |

Then it asks for a domain (empty: `http://localhost:8080`, or an SSH tunnel on Google Cloud), one model key, and your email and a password for the first account. Then it makes `.env` with new secrets, pulls Ren's images, starts Ren and makes your account. It takes a few minutes.

To run it without questions, set `REN_TARGET` (`local` or `gcp`), `REN_DOMAIN`, `REN_MODEL_KEY`, `REN_OWNER_EMAIL` and `REN_OWNER_PASSWORD`, and for `gcp` also `REN_GCP_PROJECT`, `REN_GCP_ZONE` and `REN_GCP_NAME`.

In `~/ren`, `./install.sh` applies a change to `.env`, and `./install.sh --check` checks Docker, memory, disk and ports and changes nothing. Check that Ren runs with `docker compose ps` and `curl http://localhost:8080/health`.

People you invite get their invitation, and new accounts their confirmation code, in Ren's log, unless you set up email below:

```bash
docker compose logs server | grep -A8 "Email to"
```

### From a checkout

To run Ren from your own changes, build the images on the machine. This needs [Bun](https://bun.sh) and Node.js 22, and takes about 15 minutes:

```bash
git clone https://github.com/renai-labs/ren && cd ren/self-host
./install.sh --build
```

## What runs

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

| Service    | What it does                                                                            |
| ---------- | --------------------------------------------------------------------------------------- |
| `web`      | Serves the app at `/app/` and sends every other path to the server, on one origin.      |
| `server`   | Ren's API. Starts each brain as a container of `ren-machine` through the host's Docker. |
| `egress`   | The only way out of a brain container. It puts the real keys into requests.             |
| `litellm`  | The models of `litellm.yaml`, with your keys.                                           |
| `postgres` | Ren's database.                                                                         |
| `rustfs`   | Storage for drives.                                                                     |

## Security

1. The server holds the Docker socket. Anyone who controls the server controls the machine. Run Ren on a machine that runs nothing else.
2. Sign-up is open: anyone who can reach Ren's address can make an account that uses your model keys. Without a domain, Ren serves plain HTTP on port 8080 of every interface, and Docker's ports bypass `ufw`. Let only your people reach it, with a VPN or your cloud's firewall.
3. A brain container joins only `ren-sandbox`, which has no route out. Agents reach the internet, Ren, LiteLLM and RustFS through the egress. They cannot reach Postgres, your local network or cloud metadata (`egress.yaml`).
4. Model keys stay in LiteLLM. A brain holds only a placeholder, which the egress replaces.
5. `.env` holds every secret. Keep a copy: without `ENVELOPE_KEYS`, Ren cannot open the secrets and app accounts it stored.

## Models

`litellm.yaml` lists the models. Each model needs the key of its provider in `.env`. To add a model, copy an entry, then run `docker compose restart litellm server`.

With an OpenRouter key, the installer sets `LITELLM_CONFIG=./litellm.openrouter.yaml`: the same models, each through OpenRouter.

## A domain with HTTPS

The installer asks for the domain the first time. To add one later, set these in `.env`, point the domain at the machine and run `./install.sh` in `~/ren`:

```bash
REN_ADDRESS=ren.example.com
REN_PUBLIC_URL=https://ren.example.com
REN_PORT=80
REN_HTTPS_PORT=443
```

## Email

Emails go to the server's log until you set `POSTMARK_SERVER_TOKEN` and `EMAIL_FROM` in `.env`.

## Update and back up

Back up first: the server updates the database when it starts, and nothing undoes it. Copy `.env`, `litellm.yaml`, `litellm.openrouter.yaml` and `ren-settings.json`, then:

```bash
docker compose exec -T postgres pg_dump -U ren -d ren --format=custom > ren-database.dump
docker run --rm -v ren-self-host_rustfs:/data:ro -v "$PWD":/backup alpine:3.22 \
  tar czf /backup/ren-drive.tar.gz -C /data .
```

Then run the installer again. It keeps the four files above and replaces `docker-compose.yml` and `egress.yaml`. It writes the release's tag to `REN_VERSION` in `.env`; to install one release, pipe it to `REN_REF=v1.2.3 sh`.

## Uninstall

This deletes the database, the drives and every brain:

```bash
docker rm --force $(docker ps --all --quiet --filter label=ren.owner=ren-self-host)
docker compose down --volumes
```

## Not in a self-hosted Ren

| Part                                        | Why                                                              |
| ------------------------------------------- | ---------------------------------------------------------------- |
| Billing and credits                         | Ren Cloud only. You pay your model providers directly.           |
| Connecting a Claude or ChatGPT subscription | Ren Cloud only. Use API keys in `.env`.                          |
| Managed apps                                | Ren Cloud only.                                                  |
| Slack and GitHub                            | Not available yet.                                               |
| Sign in with Google                         | Off until you set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. |
| Pausing idle brains                         | Not built. An idle brain container keeps its memory.             |

## Troubleshooting

| Problem                               | Check                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------- |
| A chat gets no answer                 | `docker compose logs server`, then the brain: `docker logs ren-brn_<id>-1` |
| A request from an agent fails         | `docker compose logs egress`: each request is one line, with its action    |
| No models in the picker               | A key in `.env`, then `./install.sh` in `~/ren`                            |
| The network `172.31.200.0/24` clashes | Change it in `docker-compose.yml` and the deny list in `egress.yaml`       |
