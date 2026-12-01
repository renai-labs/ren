<p align="center">
  <a href="https://useren.ai">
    <img src="packages/site/public/ren_logo_dark.svg" alt="Ren" width="72">
  </a>
</p>
<h1 align="center">Ren</h1>
<p align="center">Define agents and chain them into workflows your team shares.</p>
<p align="center">
  <a href="https://useren.ai">Website</a> ·
  <a href="https://useren.ai/docs">Docs</a> ·
  <a href="https://discord.gg/JwUnbrvNmR">Discord</a> ·
  <a href="#self-hosting">Self-hosting</a>
</p>

[![Ren](.github/assets/screenshot.png)](https://useren.ai)

Ren is in beta.

### Factories

A factory chains the agents of a space: each agent hands the task to the next, and a person decides where you set it. [Learn more](https://useren.ai/docs/factory/).

[![A factory of six agents](.github/assets/factory.png)](https://useren.ai/docs/factory/)

### Get started

Use Ren at [useren.ai](https://useren.ai), or [host it yourself](#self-hosting).

### Self-hosting

```bash
curl -fsSL https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh | sh
```

Recommended machine:

|         | AWS                                     | Google Cloud                                    |
| ------- | --------------------------------------- | ----------------------------------------------- |
| Machine | EC2 `t3.xlarge` (4 vCPU, 16 GB)         | Compute Engine `e2-standard-4` (4 vCPU, 16 GB)  |
| Disk    | Ubuntu 24.04, 30 GB gp3                 | Ubuntu 24.04, 30 GB balanced                    |
| Inbound | TCP 22, 80, 443                         | TCP 22, 80, 443                                 |
| Address | Elastic IP, with your domain's A record | Static external IP, with your domain's A record |

[self-host/README.md](self-host/README.md) has the details.

### Documentation

[useren.ai/docs](https://useren.ai/docs)

### Contributing

Ren does not accept outside contributions. To report a bug or request a feature, [open an issue](https://github.com/renai-labs/ren/issues/new/choose).

---

**Join our community** on [Discord](https://discord.gg/JwUnbrvNmR).
