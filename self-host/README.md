# Self-hosted Ren

Run Ren on one machine with Docker, on model keys you bring. This is a preview: one machine, for one team.

```bash
curl -fsSL https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh | sh
```

The installer asks where Ren runs, this machine or a new Google Cloud VM, then for a domain, a model key and your account. [Self-hosting](https://useren.ai/docs/developers/self-hosting/) in Ren's docs covers models, email, backups, updates and troubleshooting.

In this folder, `./install.sh` applies a change to `.env`, `./install.sh --check` checks Docker, memory, disk and ports, and `./install.sh --build` builds the images from a clone.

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
2. Sign-up is open to anyone who can reach Ren's address, and without a domain, port 8080 is open on every interface, past `ufw`. Keep Ren behind a VPN or a firewall.
3. A brain container joins only `ren-sandbox`, which has no route out. Agents reach the internet, Ren, LiteLLM and RustFS through the egress. They cannot reach Postgres, your local network or cloud metadata (`egress.yaml`).
4. Model keys stay in LiteLLM. A brain holds only a placeholder, which the egress replaces.
5. `.env` holds every secret. Keep a copy: without `ENVELOPE_KEYS`, Ren cannot open the secrets and app accounts it stored.
