# English guide

[Overview](../README.en.md)

**Manage a Proxmox VE node from your desktop.** Install the [latest Windows MSI](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.msi), open PiVErt and select **EN**. Connect over SSH with a saved admin profile. In **Catalog → Deploy an app**, choose the Docker image, CT name, network zone and allowed clients. Connect OPNsense for routed access. **Review deployment → Apply** creates a CT, installs Docker, configures Proxmox and OPNsense rules and checks the TCP port from the CT. Open **Instances → Manage** to edit resources and network settings, authorize a public key, control power, take a snapshot or clone a guest.

## Working with Pili

When chat history is included, Pili receives a short summary of the last result for each available planning tool in the current chat. A verified SSH result helps Pili choose direct commands again for similar work. Select **SSH only** below the message to restrict Pili to SSH plans on the node and local history. This requires node-wide plan access. Clear it to restore the usual tools.

By default, each plan waits for **Apply**. To approve the rest of the same request, check **Approve on my behalf** before selecting **Apply**. This can include new SSH commands with the connected account’s permissions. Each follow-up plan appears for three seconds before submission. Select **Take back control** to return to manual review. Work already started can finish. If an SSH command fails with a known exit code and its output is shared, Pili can correct it and continue without another click. Delegation ends after three failed plans in a row, a denied permission, an unknown result or any other failed plan type. It also ends with the request or when you close Pili. A plan in the chat stays valid for thirty minutes. The WAN/LAN migration checklist still requires a manual confirmation.

## Try it offline

1. Download the [Windows ZIP](https://github.com/tomasgosselin/pivert/releases/latest/download/PiVErt-Windows-x64.zip) and find `PiVErt/dist/PiVErt.html` inside it. You can also [build from source](../CONTRIBUTING.md#compiler-et-lancer-les-sources) with Node.js 24 and pnpm 11.
2. Extract **PiVErt.html**, open it in your browser and select **EN**. In an empty library, go to **My fleet → Load sample fleet**. The demo runs offline with three sample hosts and fourteen days of history.
3. Open **Versions · 14** for **Demo · Web services**. Compare revisions 13 and 14 to see how the `net0` interface on container `portail` moved from VLAN 20 to VLAN 10. In **Interconnections**, select VLAN 10 to find it on `pve-brux-01`.

## Use your own inventory

The standalone file accepts JSON imports and stores projects in your browser. The self-hosted server keeps projects in SQLite and supports scheduled collection, notifications and [team access](serveur.md).

Desktop uses WebView2 and the same saved projects, SSH profiles and vault as the portable build. In **OPNsense rules**, save the API credentials in the encrypted vault, even offline. Connect once to manage rules across pages. By default, the next launch reopens the vault with your Windows account and checks the last connected firewall and active SSH host. Lock the vault to turn off automatic unlock. On Windows, you can set a 6 to 12-digit PIN in **SSH connection**. It replaces automatic unlock and reopens the vault at launch, after ten idle minutes or after locking. Five errors in a row remove it, and the passphrase is required again. If the vault locks while one of Pili’s plans is waiting, PiVErt asks for the PIN after you click **Apply**, then runs that plan. Applying changes also reloads other pending firewall changes. With the MSI installed from 2.5.1 onwards, use **Updates → Check for updates → Update and restart PiVErt**. Earlier versions need one last manual MSI launch. The portable executable is replaced manually.

Read and open an inventory with a saved SSH admin profile, then select **CTs and Docker → Detect Docker**. Start, reboot or shut down an LXC container, manage Docker containers and images, or validate and edit a detected Compose file. Saving creates a backup inside the CT. Select **Up** separately to apply changes. **Shell and consoles** opens an interactive SSH terminal inside PiVErt for nodes and CTs. On Windows, **Open in PiVErt** also supports Proxmox web consoles, including noVNC for VMs. These actions run with your actual account permissions.

If using **Start.cmd** from the ZIP, use the private link printed by the launcher. In **Overview**, select **SSH connection**, **Import report** or **My fleet**. **Detailed inventory over SSH** sends the bundled read-only script to Python 3 in an existing admin session. A key restricted to the resource list still returns a limited inventory. Save the map to reopen the latest revision in the same browser. Use the host selector to switch projects. **Open simulation** takes you to the separate deployment demo. The [installation guide](distribution.md) also covers Linux, macOS and Docker.

Network maps show observed bridges and VLANs. Verify physical links and trunk settings separately. The simulator makes no changes to Proxmox. [Team operations through the Proxmox API](operations.md) are experimental, disabled by default and require an authenticated administrator, a separate token and explicit confirmation.
