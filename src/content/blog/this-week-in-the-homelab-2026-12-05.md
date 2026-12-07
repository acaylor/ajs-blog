---
title: 'This week in the homelab- December 5, 2026'
author: aj
date: 2026-12-06
image: /images/this-week-in-the-homelab-2026-12-05/hero.jpg
description: 'Swapping RAM on gamma to feed a new RTX 3090 host (sigma), moving ayymd, papa, and sigma onto static IPs outside DHCP, rebuilding my Fedora bootstrap script, and finishing the tower route and masonry in Isle of Babel 2.'
categories:
  - Homelab
tags:
  - this-week-in-the-homelab
  - homelab
  - proxmox
  - kubernetes
  - k3s
  - fedora
  - nvidia
  - mise
  - godot
  - renovate
---

[Last week](/posts/this-week-in-the-homelab-2026-11-28/) was a k3s Ubuntu 26.04 migration and retiring the three HP Proxmox hosts. This week was quieter on the cluster itself: finishing `gamma`'s memory swap for a new RTX 3090 host (`sigma`), moving three hosts onto static IPs outside DHCP, rebuilding my Fedora bootstrap script, and landing two big milestones in Isle of Babel 2.

## `gamma`'s memory swap and `sigma`

Last week I trimmed [`nas-backup`](/posts/proxmox-nas-vm/) on `gamma` from 64 GB to 32 GB (with ZFS ARC capped at 24 GiB) so `gamma`'s VMs would fit inside 64 GB instead of 96 GB. That freed up its two 32 GB TeamGroup DIMMs for `sigma`, a new Ryzen 7 5700G + RTX 3090 host that will eventually join [k3s](/posts/k3s-homelab/). In their place, `gamma` got a 2× 16 GB Corsair DDR4-3200 kit alongside its existing 2× 16 GB G.Skill kit.

On Sunday morning I drained `worker-04`, locked [kured](/posts/kured/), shut down the four VMs in order, and rebooted `gamma` onto kernel `7.0.14-30-pve` first so the hardware swap wouldn't coincide with a kernel change. After that came back (about two minutes of downtime), I swapped the RAM, turned off Secure Boot to run a full pass of `memtest86+` 7.20 (0 errors at 3200 MT/s), and turned Secure Boot back on. All four VMs started up with no issues on the 64 GB layout.

## Static IPs outside DHCP for `ayymd`, `papa`, and `sigma`

`ayymd` (my RTX 4090 k3s GPU agent) and `papa` (my RTX 5090 Fedora/Windows workstation) had both been sitting inside my router's DHCP pool, and `sigma` grabbed a DHCP lease on first boot too. I moved all three into an unused static block outside DHCP (using example addresses in `192.168.10.0/24`, with `.100–.199` as the DHCP range):

| Host    | Role                     | Old IP           | New IP          |
| ------- | ------------------------ | ---------------- | --------------- |
| `ayymd` | k3s GPU agent (RTX 4090) | `192.168.10.112` | `192.168.10.31` |
| `papa`  | Workstation (RTX 5090)   | `192.168.10.145` | `192.168.10.32` |
| `sigma` | New GPU host (RTX 3090)  | `192.168.10.163` | `192.168.10.33` |

Moving `ayymd` touched two of my private Gitea repos:

- **Terraform and Ansible infrastructure repo:** updated `ayymd`'s `ansible_host` in the inventory so the k3s playbook rendered the new `node-ip` into `/etc/rancher/k3s/config.yaml`. After switching the NIC in NetworkManager and locking `kured`, I ran the k3s playbook limited to `ayymd` and restarted `cilium` and `cilium-envoy`. Within a minute Cilium Direct Routing and the kubelet serving cert were healthy on the new IP, and pods on `worker-02` could reach [Ollama](/posts/qwen-ollama-kubernetes-rtx-4090/) again.
- **Docker Compose repo for `rigel`:** pointed [Caddy](/posts/caddy/)'s ComfyUI `reverse_proxy` upstream at `ayymd`'s new IP and restarted the Caddy container (its `Caddyfile` is bind-mounted as a single file).

Two small surprises came up along the way:

- **Netplan overriding NetworkManager on `sigma`.** Setting `ipv4.method manual` with `nmcli` wouldn't stick because Ubuntu's installer config (`/etc/netplan/00-installer-config.yaml`) still had `dhcp4: true`, which netplan merges on top of NetworkManager's generated YAML. Setting `dhcp4: false` and running `netplan apply` dropped the old lease.
- **Stale AdGuard replicas.** After updating the DNS rewrites on `rigel`, `vega` and `blackhole` kept serving the old addresses while waiting on the two-hour `adguardhome-sync` interval. Restarting `adguardhome-sync` on `rigel` pushed the new records to all three [AdGuard](/posts/adguard-home-dns-tuning/) resolvers immediately.

## Fedora host bootstrap in `linux_setup`

After setting up `papa` on Fedora 45 with Secure Boot and an RTX 5090 mid-week, I folded those root-level steps into [linux_setup](https://github.com/acaylor/linux_setup) so a fresh Fedora box doesn't need manual setup:

- **Fedora bootstrap (`fedora-dev-bootstrap.sh`):** installs RPM Fusion free/nonfree using dnf5-compatible commands (the old `dnf groupupdate` syntax is gone in dnf5) and Steam. When a PCI scan finds an NVIDIA GPU, it also installs and builds `akmod-nvidia` plus CUDA packages, queues the akmods Secure Boot signing key (`kmodgenca` + `mokutil --import`) if needed, and sets up the NVIDIA Container Toolkit with `nvidia-cdi-refresh` for Podman CDI. Every step is safe to rerun.
- **Zsh with Antidote:** replaced the old oh-my-zsh installer in `zsh-setup.sh` with an opt-in [Antidote](/posts/zshell-2026/#recommended-addons) setup. Its `.zshrc` already includes [`mise`](/posts/linux-development-environment-with-mise/)'s shell activation so rerunning `mise bootstrap` doesn't append duplicate blocks, while per-machine tweaks stay in `~/.zshrc.local` and `~/.p10k.zsh`.
- **Native hardware tools and cleanup:** moved `btop`, `nvtop`, `lm_sensors`, `smartmontools`, and `nvme-cli` to the distro package managers (`dnf` and `apt`, keeping Homebrew on macOS) instead of `mise`, and removed 13 unused Fedora and oh-my-zsh scripts.

I also updated the work `mise` profile in the same repo to restore Node 24 and add GitHub Copilot CLI, `pnpm` 12, `betterleaks`, and `stern`.

## Isle of Babel 2

Two milestone-1 pull requests merged in my private [Isle of Babel 2](/posts/this-week-in-the-homelab-2026-11-21/#isle-of-babel-2) GitHub repo this week:

- **Walkable exterior route to the observatory roof:** landed the open PR from last week. A spiral stair inside a short turret beside the plinth leads out to six open exterior flights winding around the tower drums, with seven shut doors, barrier-height parapets on every open edge, and walk-around galleries up to the open roof beside the armillary. The full climb from spawn is 199.6 m, about 80 seconds at walking speed.
- **Finished tower exterior masonry:** replaced the blockout textures across the whole exterior without changing route geometry or collision. The walls and paving now use a procedural limestone ashlar shader with continuous world-coordinate joints and per-block tint variation, paired with a Blender generator for molded bands, corbels, and dressed trim. The turret got a standing-seam copper roof with patina and a compass vane, the observatory got leaded glazing and a flagstone roof, and two more braziers went onto the upper galleries. Rendered triangles landed at 113,322 (under the 120,000 budget) and texture memory dropped from 43 to 39 MiB (budget: 45 MiB).

I opened a follow-up issue to polish a few close-up details: jagged vertical joints at grazing angles, weathering on the door surrounds and stair risers, and shallow-angle window reflections.

![Wide view of the finished Isle of Babel 2 limestone tower on the dark volcanic summit, showing the spiral exterior stairs, crenellated galleries with lit braziers, arched leaded windows, teal copper turret roof, and roof armillary sphere above green island slopes, clouds, and turquoise shoreline.](/images/this-week-in-the-homelab-2026-12-05/isle-of-babel-2-tower.png)

## Also this week

- Published [OpenCode and Ollama but with 256K context on an RTX 5090](/posts/opencode-ollama-256k-context/), covering Qwen3.8-27B at its full 262K context window entirely on the GPU at about 128 tokens per second.
- Published [What 20 years of strategy games taught me about agentic development](/posts/strategy-games-and-agentic-development/).
- Opened a PR in my private utility scripts repo on Gitea for `nvbench`, a dependency-free threaded `O_DIRECT` disk benchmark in C with a wrapper script that compiles it in `/tmp`, runs sequential and random read/write tests, logs NVMe temperature, and cleans up after itself. I wrote it for hosts without `fio` (on Ubuntu 26.04, `fio` pulls in GlusterFS and NBD libraries so you can't just unpack it) and tested it on `ayymd`'s Samsung 9100 PRO 2 TB NVMe.

## Updates

[Renovate](/posts/renovate/) merges this week across my private Gitea repos and GitHub:

- In the cluster: [VersityGW](/posts/replacing-minio-with-versity-gateway/) `0.4.13`, [Hermes Agent](/posts/hermes-agent-on-kubernetes/) `0.23.6`, UniFi Poller `5.12.0`, n8n (`2.50.3` → `2.50.7`), and SearXNG (`2026.12.1` and `2026.12.4`).
- On `rigel`, `vega`, and `blackhole`: Grafana `13.3.2`, Loki `3.7.11`, Grafana Alloy `1.22.0` (`rigel` and `vega`), and cAdvisor `0.61.1` on all three.
- On GitHub and this blog: bundled Renovate updates for the blog (Astro `7.4.14`, `@astrojs/rss`, `@astrojs/sitemap`, ESLint, and `html-validate`), plus `actions/checkout` v7 and `jdx/mise-action` v5 in `linux_setup`.

Still waiting on a closer look are four major-version bumps: AdGuard Home `v1` (across `alpha`, `blackhole`, `rigel`, and `vega`), CloudNativePG PostgreSQL `19`, n8n `v3`, and [Gitea runner](/posts/gitea-actions-runner/) `v6` (`rigel`). Also still open: Argo CD `3.6.4`, Actual Server `26.12.0` (`vega`), and Fluent Bit `5.2.1` (`blackhole`).

## Next

Next week I plan to:

- Join `sigma` to the k3s cluster now that its RAM is installed and its static IP is set up.
- Land the close-up exterior stone polish in Isle of Babel 2.
- Work through the major-version Renovate queue and keep watching for the upstream k3s fix for the containerd AppArmor signal bug.

## Productivity stack

It's been about a month since I last listed my daily stack, so here's where things stand:

- macOS 27.2.1
- rex 1.0.1 (replacing [Herdr](/posts/agent-orchestration-with-herdr/); more on that in a separate post this week)
- Claude Code 2.1.336
- Codex 0.174.0
- OpenCode 1.19.6
- Pi 1.8.0
- Antigravity CLI 1.5.25
- Neovim v0.12.7
- mise 2026.12.3
- k3s v1.36.6+k3s1

![Rex on macOS showing local and remote sessions for This Mac, Macdaddy, and Ayymd in the sidebar, with an Antigravity CLI session editing this post in the main pane.](/images/this-week-in-the-homelab-2026-12-05/rex-sidebar-sessions.png)

![Rex on macOS in a three-pane split layout without the sidebar: zsh running glab on the left, a blog repo shell top right, and Yazi browsing the repository bottom right.](/images/this-week-in-the-homelab-2026-12-05/rex-split-panes.png)
