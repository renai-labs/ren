# Self-hosted Ren

Run Ren on one machine with Docker. You bring the model keys. This is a preview: one machine, for one team. The server controls Docker on that machine.

## Requirements

- A Linux or macOS machine with Docker and Docker Compose, 4 CPUs, 8 GB of memory and 30 GB of free disk.
- [Bun](https://bun.sh) and Node.js 22 or newer, to build Ren's images.
- At least one model key: Anthropic, OpenAI or OpenRouter.

## Start

```bash
cd self-host
./setup.sh --check   # optional: checks Docker, disk and ports, and changes nothing
./setup.sh
```

`setup.sh` makes `.env` with new secrets, asks for one model key, builds the images, starts Ren and makes your account. Then it prints where to sign in, by default <http://localhost:8080>. It takes about 15 minutes the first time.

To run it without questions, put the key in `.env` and set `REN_OWNER_EMAIL` and `REN_OWNER_PASSWORD`.

`setup.sh` is safe to run again. Run it after `git pull` to update Ren.

People you invite get their sign-up email in Ren's log, unless you set up email below:

```bash
docker compose logs server | grep -A8 "Email to"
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
2. A brain container joins only `ren-sandbox`, which has no route out. Agents reach the internet, Ren, LiteLLM and RustFS through the egress. They cannot reach Postgres, your local network or cloud metadata (`egress.yaml`).
3. Model keys stay in LiteLLM. A brain holds only a placeholder, which the egress replaces.
4. `.env` holds every secret. Keep a copy: without `ENVELOPE_KEYS`, Ren cannot open the credentials it stored.

## Models

`litellm.yaml` lists the models. Each model needs the key of its provider in `.env`. To add a model, copy an entry, then run `docker compose restart litellm server`.

## A domain with HTTPS

In `.env`:

```bash
REN_ADDRESS=ren.example.com
REN_PUBLIC_URL=https://ren.example.com
REN_PORT=80
REN_HTTPS_PORT=443
```

Point the domain at the machine, then run `./setup.sh`. Caddy gets the certificate.

## Email

`EMAIL_TRANSPORT=log` writes emails to the server's log. To send them, set `EMAIL_TRANSPORT=postmark`, `POSTMARK_SERVER_TOKEN` and `EMAIL_FROM`.

## Not in a self-hosted Ren

| Part                                        | Why                                                              |
| ------------------------------------------- | ---------------------------------------------------------------- |
| Billing and credits                         | Ren Cloud only. You pay your model providers directly.           |
| Connecting a Claude or ChatGPT subscription | Ren Cloud only. Use API keys in `.env`.                          |
| Managed apps                                | Ren Cloud only.                                                  |
| Slack and GitHub                            | Off until you create your own Slack and GitHub apps.             |
| Sign in with Google                         | Off until you set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. |
| Pausing idle brains                         | Not built. An idle brain container keeps its memory.             |

## Troubleshooting

| Problem                               | Check                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------- |
| A chat gets no answer                 | `docker compose logs server`, then the brain: `docker logs ren-brn_<id>-1` |
| A request from an agent fails         | `docker compose logs egress`: each request is one line, with its action    |
| No models in the picker               | A key in `.env`, then `docker compose restart litellm server`              |
| The network `172.31.200.0/24` clashes | Change it in `docker-compose.yml` and the deny list in `egress.yaml`       |
