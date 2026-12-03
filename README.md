<p align="right">
  <a href="https://useren.ai"><img src=".github/assets/icons/website.svg" alt="Website" width="20" height="20"></a>&nbsp;&nbsp;
  <a href="https://discord.gg/JwUnbrvNmR"><img src=".github/assets/icons/discord.svg" alt="Discord" width="20" height="20"></a>&nbsp;&nbsp;
  <a href="https://x.com/renaibuild"><img src=".github/assets/icons/x.svg" alt="X" width="20" height="20"></a>&nbsp;&nbsp;
  <a href="https://www.linkedin.com/company/111228943/"><img src=".github/assets/icons/linkedin.svg" alt="LinkedIn" width="20" height="20"></a>
</p>

<p align="center">
  <a href="https://useren.ai">
    <img src="packages/site/public/ren_logo_dark.svg" alt="Ren" width="72" height="73">
  </a>
</p>
<h1 align="center">Ren</h1>
<p align="center">Ren is a platform to build agent factories. Delegate your first task, then scale from a single chat into an autonomous factory your whole team runs on.</p>

[![Ren](.github/assets/screenshot.png)](https://useren.ai)

Ren is in beta.

### Factories

A factory chains the agents of a space: each agent hands the task to the next, and a person decides where you set it. [Learn more](https://useren.ai/docs/factory/).

[![A factory of six agents](.github/assets/factory.png)](https://useren.ai/docs/factory/)

### Self-hosting

```bash
curl -fsSL https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh | sh
```

Recommended instance:

|         | AWS                                     | Google Cloud                                    |
| ------- | --------------------------------------- | ----------------------------------------------- |
| Machine | EC2 `t3.xlarge` (4 vCPU, 16 GB)         | Compute Engine `e2-standard-4` (4 vCPU, 16 GB)  |
| Disk    | Ubuntu 24.04, 30 GB gp3                 | Ubuntu 24.04, 30 GB balanced                    |
| Inbound | TCP 22, 80, 443                         | TCP 22, 80, 443                                 |
| Address | Elastic IP, with your domain's A record | Static external IP, with your domain's A record |

[self-host/README.md](self-host/README.md) has the implementation details.

### Documentation

The [product docs](https://useren.ai/docs) explain chats, tasks, agents and factories. The [developer docs](https://useren.ai/docs/developers/) cover the CLI, the API, deploying agents as code and the MCP server.

### Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to report a bug, suggest a feature or send a pull request.

### License

Ren is released under the [MIT License](LICENSE). Code under `repos/` keeps the license of its upstream project.
