# ![PiVErt — Your Proxmox VE network, mapped.](docs/brand/banner.png)

[Français](README.md) · **English**

**Say what you want to do on your Proxmox server. Pili prepares the plan, you approve it, PiVErt runs it and checks the result.**

PiVErt is a Windows app for managing a Proxmox VE server from your computer. You can use the menus or go through **Pili**, its built-in assistant. Pili reads the real state of the server and works with the same connections as you.

[**Install PiVErt**](https://github.com/tomasgosselin/pivert/releases/latest) · [English guide](docs/english.md) · [Try it without a server](#try-it-without-a-server)

![Pili next to the map of a fictional server](docs/assistant.png)

## How it works

On its own, an AI model can explain a command. It cannot see your server or tell whether the command worked. PiVErt is its **harness**: it gives the model tools, limits and a way to check the result.

1. **Ask.** Describe the result you want in your own words.
2. **Read.** Pili looks up the machines, network and settings it needs, within the limits you allowed.
3. **Propose.** It shows a plan with the target, the changes and their effects.
4. **Approve.** Select **Apply** for this plan. To delegate follow-up approvals, check [**Approve on my behalf**](docs/english.md#working-with-pili) first. Delegation ends with the request.
5. **Verify.** PiVErt runs the steps, reads the server again and stops at the first failure or doubt.
6. **Keep a record.** The outcome stays in the conversation and in **Activity**.

## What you can ask

| You ask | Pili can |
| --- | --- |
| “What is running in my containers?” | List services, Docker containers and published ports |
| “What is in this network zone?” | Match bridges, VLANs, addresses and OPNsense |
| “Give Paperless 4 GB of RAM” | Prepare the change, apply it once approved and read the value back |
| “Clone this CT, then start the copy” | Run two plans with manual or delegated approval |
| “Assign this router port to Workshop” | Configure the interface through the OPNsense API |
| “Find out why this service isn’t responding” | Propose SSH commands, read their results and adapt the next step |

Pili uses the functions that your own Proxmox installation publishes. It can therefore prepare operations that have no button in PiVErt.

## Without the assistant

The menus work without an AI account.

- **Manage CTs and VMs**: resources, network, power, snapshots, clones, SSH keys and consoles.
- **Deploy a Docker app** in a new CT, with its Proxmox and OPNsense access rules.
- **See the network**: zones, VLANs, topology and differences between your drawing and the server.
- **Track a fleet**: inventories, history, alerts and documentation you can export.

## Install

1. Download [the MSI for Windows x64](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.msi), install it, open PiVErt and select **EN**. A [portable executable](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.exe) is also available.
2. In **Overview → SSH connection**, verify the server fingerprint, choose your key and select **Connect node**.
3. Open **Pili** with the sparkles icon and select **Continue with ChatGPT**. You need an account whose plan can be used in other apps.

Pili currently works with ChatGPT. Other providers, including Anthropic, and open models are planned for later.

Current releases target Windows. The [installation guide](docs/distribution.md), in French, covers the other options.

## Try it without a server

Download the [Windows ZIP](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.zip), extract it and open `PiVErt/dist/PiVErt.html` in your browser. Select **EN**, then **My fleet → Load sample fleet**. This demo runs offline with three fictional servers. Pili is not available in it.

## Before you use it

- **PiVErt has your permissions.** Operations run with the account you connect. With a root account, an approved command can change the whole server.
- **Check what you approve.** Pili can make mistakes. Delegation can include SSH commands on the node. **Take back control** stops future approvals. Completed changes stay in place. Keep a backup and a separate way in.
- **Your data.** SSH keys, saved passwords and the vault stay on your computer. Your questions and the readings you allow are sent to OpenAI. The filter masks the secrets it recognizes, with no guarantee on free text.
- **Automated tests use simulated servers.** Start with a machine that doesn’t matter.

## Documentation

The [English guide](docs/english.md) covers the main features. The detailed guides are in French.

| Topic | Guide |
| --- | --- |
| Pili, its access and its operations | [docs/pili.md](docs/pili.md) |
| Installation, CTs and VMs, deployment, OPNsense | [docs/distribution.md](docs/distribution.md) |
| SSH connection, inventories, map and simulation | [docs/inventaire.md](docs/inventaire.md) |
| Several servers, history, alerts and exports | [docs/parc.md](docs/parc.md) |
| Team use | [docs/serveur.md](docs/serveur.md) |
| Command line and API | [docs/integrations.md](docs/integrations.md) |
| Build and contribute | [CONTRIBUTING.md](CONTRIBUTING.md) |

[Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md) · [Report a security issue](SECURITY.md)

## Contributors

- [@tomasgosselin](https://github.com/tomasgosselin), author and maintainer.
- **Codex**, OpenAI’s AI assistant, contributes to the code, targeted checks and documentation.

## License

PiVErt is released under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`). PiVErt is an independent project. Its dependencies, including Inter, Lucide and Simple Icons, keep their own licenses. Trademarks belong to their respective owners.
