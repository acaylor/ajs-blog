---
title: 'This week in the homelab- December 12, 2026'
author: aj
date: 2026-12-12
image: /images/this-week-in-the-homelab-2026-12-12/hero.jpg
description: 'Replacing Ollama with llama-server on ayymd and sigma, upgrading Hermes Agent to 1.0, syncing my dev hosts on linux_setup, and seven Isle of Babel 2 pull requests.'
categories:
  - Homelab
tags:
  - this-week-in-the-homelab
  - homelab
  - kubernetes
  - k3s
  - llama.cpp
  - llm
  - nvidia
  - ansible
  - grafana
  - godot
  - renovate
---

[Last week](/posts/this-week-in-the-homelab-2026-12-05/) was RAM swaps and static IPs to get `sigma` (my new RTX 3090 host) ready. This week I put `sigma` to work and replaced Ollama with `llama-server` from llama.cpp, running as a systemd service across two GPU hosts, one for agents and one for chat. I also upgraded Hermes Agent to 1.0, got my dev hosts back in sync with `linux_setup`, and merged seven pull requests in Isle of Babel 2.

## Replacing Ollama with `llama-server`

### Benchmarks first

Before changing anything, I wrote a set of benchmark scripts in my private utility scripts repo on Gitea so every host is measured the same way:

- **`llmbench.py`** sends one cold chat request per prompt length against a shared, checksummed prompt corpus and reads prefill speed, decode speed, and multi-token prediction (MTP) draft acceptance from the server's own timings. I used it to compare Qwen4-35B-A3B across `sigma` (RTX 3090), `ayymd` (RTX 4090), `papa` (RTX 5090), and my MacBook Pro (M5 Pro, covered in [How to run local LLMs on a MacBook Pro in 2026](/posts/how-to-run-local-llms-on-a-macbook-pro/)).
- **`llm-fit-sweep.py`** tests each `llama-server` config and records whether it loads, how much VRAM it uses, and whether it survives a prompt at about 95% of its context limit. A config that's a few hundred MiB too tight will load cleanly and then crash on the first real request.
- **`pi-agent-bench/`** runs a fixed Pi coding task (five seeded bugs, a 130 KB spec, and a hidden checker) with one or more concurrent clients. Raw tokens per second doesn't tell you how a config holds up under an agent loop, so I used this to pick the agent config.

Based on the numbers, I split the workload across two GPUs. A single 24 GB card can serve a 128K agent context or a few fast chat slots, but not both: on `ayymd` alone, a chat message sent while the agent was reading a large file waited 9 to 18 seconds before it started replying.

| Host    | GPU      | Serves          | Config                                                                    |
| ------- | -------- | --------------- | ------------------------------------------------------------------------- |
| `ayymd` | RTX 4090 | Hermes Agent    | 128K context, 1 slot, experts for 8 MoE layers on CPU, q8_0 KV, MTP draft |
| `sigma` | RTX 3090 | Open WebUI chat | 48K context across 3 slots, full model in VRAM, q8_0 KV                   |

Extra slots on `ayymd` didn't help. With experts spilled to system RAM, the server finishes one agent task every 36 to 41 seconds regardless of slot count, and splitting the shared context pool across four slots failed half the runs with "Context size has been exceeded." `ayymd` gets one slot, and Hermes is capped at two parallel subagents. On `sigma`, with the full model in VRAM, three slots pushed aggregate throughput to 2.7× a single user.

### Rolling it out with Ansible

Three pull requests in my private Terraform and Ansible infrastructure repo on Gitea added an `llm_server.yml` playbook:

- **`llama-server` systemd unit:** rendered from per-host variables. It runs as a dedicated `llama` user from `/opt/llama.cpp` (installed by the new `ubuntu-llama-cpp.sh` script in [linux_setup](https://github.com/acaylor/linux_setup)), with the model hard-linked into `/var/lib/llama/models` to avoid duplicating the weights on disk. `ExecStartPost` waits for `/health`, and both hosts now boot to `multi-user.target` so no desktop session holds GPU memory.
- **nftables firewall and API key:** only the k3s pod CIDR, the k3s nodes, and my workstations can reach port 8080. The API key lives in Bitwarden and reaches Hermes and Open WebUI as Kubernetes secrets through External Secrets, keeping it out of the unit file and the repo.
- **Native [Grafana Alloy](/posts/grafana-alloy-linux/) metrics:** scrapes `llama-server`'s `/metrics` endpoint, probes `/health`, and collects `nvidia-smi` memory and the systemd unit's restart counter.

Re-running the playbook produced no changes, and both hosts came back on their own after a drain and reboot.

On `ayymd`, a 101K-token request finished in 61.9 seconds with 533 MiB of VRAM free. Rebooting without the display manager greeter holding GPU memory brought free VRAM up to 914 MiB with the model loaded. I also killed the server three times with `SIGKILL`, and systemd brought it back each time in about 20 seconds.

### The 3090's hidden 450 MiB

I ran into one surprise on `sigma`. My first fit sweep showed about 505 MiB free at peak with 48K of context, right at the 500 MiB floor I'd set. The RTX 3090 driver reserves 450 MiB that can't be allocated, and the "free" figure I was reading included it, leaving only 56 MiB of actual headroom.

I re-ran the sweep with all three slots filled. Shrinking the context barely helped: q8_0 KV cache only takes about 60 MiB per 4K tokens for this model, so getting a real 500 MiB margin meant cutting each slot down to 6K tokens. Peak VRAM also stayed flat after the first request; longer chats and additional users didn't push it any higher. I kept 48K (16K per slot) as a trial and lowered the low-VRAM alert threshold to 30 MiB.

### Acceptance tests

I ran acceptance tests against the final URLs and API keys:

- **`sigma`:** 155 chat requests across 11 runs with zero errors. With three concurrent users, time to first token was about 1.5 seconds on the first message and 0.36 seconds on follow-ups, with each user decoding at ~82 tok/s. Restarting the service mid-run ended in-flight streams with a clean 503, and `/health` answered again 5.4 seconds later.
- **`ayymd`:** 18 of 18 Pi agent runs passed. Single-client runs took 42 to 58 seconds compared to 34 seconds in the earlier single-client benchmark. The server hit its expected speeds (~2,200 tok/s prefill, 128 tok/s decode); the extra time came from Pi 1.9.1 doing about 37% more thinking than 1.8.0 at the same setting and every run reading the full spec.
- **Hermes:** a real multi-step task kicked off from Telegram, with the parent agent and two parallel reviewer subagents, finished in about 12 minutes at ~1,800 tok/s prefill and ~115 tok/s decode.

### Alerts and retiring Ollama

In my Argo CD repo, I enabled the Grafana alerts sidecar in kube-prometheus-stack and added four Grafana-managed rules (server down, GPU memory low, requests queuing, and unit restarts) plus an LLM hosts dashboard. They live in Grafana instead of a `PrometheusRule` because Alloy on these hosts writes to a Prometheus server running on a Mac mini, which the in-cluster Prometheus doesn't see. Three of the four alerts fired in testing; filling a GPU on purpose just to trip the fourth didn't seem worth it. Grafana has no contact point configured yet, so they only show up in the UI for now.

Once both hosts were serving, I scaled Ollama to zero and moved it to `argo-apps/archived/`, the same way I retired [MinIO](/posts/replacing-minio-with-versity-gateway/). Its persistent volume uses `Retain`, so the 17 GB of models on `ayymd` stay on disk until I delete them manually. Running `llama-server` outside k3s also avoids the containerd AppArmor bug that forced Ollama's `Unconfined` override.

This replaces the setups from [Running Qwen3.8 on Kubernetes with an RTX 4090](/posts/qwen-ollama-kubernetes-rtx-4090/) and [Running Hermes Agent on Kubernetes](/posts/hermes-agent-on-kubernetes/), so I'll write up the new deployment in its own post.

## Hermes Agent 1.0

Earlier in the week, I upgraded [Hermes Agent](/posts/hermes-agent-on-kubernetes/) from `0.23.6` to `1.0.0`. Version 1.0 removes the default cap on subagent steps, so I pinned `delegation.max_iterations` back to the old default of 250. Because the config migration is one-way (schema 56 to 57), I backed up the persistent volume first and tested the new image locally with `nerdctl` against a copy, matching the Deployment's read-only root filesystem and dropped capabilities. Worth noting: conversations now reset only on `/new` or `/reset`.

## Syncing the dev hosts

`sigma` is going to become my always-on dev host, with `papa` as the GPU host I wake up when I need it. Before bootstrapping `sigma`, I compared `ayymd` (my current dev host) and `papa` and found they had drifted apart: different `mise` manifests, a week of tool-version drift, a hand-made `.zshrc` on one versus the managed one on the other, and git settings that only existed on `ayymd`. To get back to a single baseline before setting up `sigma`:

- **[linux_setup](https://github.com/acaylor/linux_setup):** `git-config.sh` now sets up [delta](https://github.com/dandavison/delta), the Git LFS filters, and credential helpers (`gh` for GitHub and `tea` for every Gitea login, read from `tea login list` so no private hostname ends up in the public repo). I also added rex setup scripts for Debian and Fedora, plus `ubuntu-profiling-tools.sh` and `ubuntu-llama-cpp.sh` for GPU hosts that don't need the full workstation bootstrap.
- **Agent settings:** my private GitHub repo for agent configs now has a `home` profile for the Linux hosts alongside the `work` profile for my Mac, so Claude Code, Codex, OpenCode, and Pi get the same model and effort settings everywhere, while hooks and trusted paths stay per host.
- **[Dotfiles](/posts/dotfiles-private-repo/):** trimmed the bare repo to the files that `linux_setup` and the agent config repo don't already own, and renamed the [Ghostty](/posts/ghostty/) config to `config.ghostty`.

After rerunning everything, the `mise` manifest and global git config matched on both hosts.

I'm also moving `ayymd`'s `~/sourcecode` (116 repos) to `papa`. Most of its 40 GB was rebuildable caches, so I wrote `clean-build-caches.py` (an open PR in `linux_setup`). It only removes a `node_modules`, `target`, or `dist` directory when the manifest that rebuilds it sits next to it, and it skips anything containing tracked files or a nested repo. Running it freed 37.5 GB, bringing the tree down to 7 GB. Before copying anything over, I took a 15.6 GB home backup of `ayymd` to `nas-backup` after fixing my [backup](/posts/linux-backups/) exclude list, which had been skipping untracked `build` and `dist` folders.

## Isle of Babel 2

Seven pull requests merged in my private [Isle of Babel 2](/posts/this-week-in-the-homelab-2026-11-21/#isle-of-babel-2) GitHub repo this week:

- **Basalt summit:** the tower now stands on exposed, jointed basalt and tuff instead of a bare brown cone, built by its own seeded Blender generator so iterating on the rock doesn't add new LFS versions of the whole island.
- **Close-up stone polish:** the follow-up from last week. Vertical joints no longer turn into jagged dark teeth at grazing angles, and door surrounds, sills, coping, and stair nosings now share the walls' limestone grain with runoff streaks under projecting edges.
- **Asset checks in CI:** checks for home-directory paths baked into files (including inside compressed `.blend` files), asset credits, LFS storage, and triangle and texture budgets. The tower sits at 118,672 of its 120,000-triangle budget.
- **Stairs, gamepad, and footsteps:** every stair ramp was catching on each step because its two triangles climbed at different slopes. Splitting the ramps into narrow strips cut the camera bump on the turret stairs from 39 mm to about 1 mm, and the full climb now takes 76.9 seconds instead of 80.3. Added gamepad support for moving, looking, sprinting, and interacting, plus surface-specific footsteps for stone, paving, and iron.
- **Shut doors:** all seven doors along the route can now be tried. Looking at one within reach shows a faint ring in the center of the screen, and pressing <kbd>E</kbd>, clicking, or pressing gamepad A lifts the ring pull and rattles the latch with six synthesized latch sounds.
- **Edges and falls:** an automated probe flood-fills the tower's collision from the spawn point to confirm the player can't step off anywhere. All 42 edges along the route were already barriers except the turret's open bay, which is now fixed. Falling no longer snaps you straight back: a pale mist rises and resets you to the last safe floor.
- **The view from every level:** fixed a hard grey seam across the overcast sky, a sharp cutoff where the sea ended, distant islands that looked like needles, and clouds that flattened into repeating discs.

I also opened an issue to raise the backdrop's triangle and texture budget (since the view is the payoff for climbing the tower) and to measure frame times on real GPUs before picking the new limits.

![View from an upper limestone gallery in Isle of Babel 2, looking past a curved stone parapet and lit brazier over dark jointed basalt rocks, green island slopes, turquoise shoreline, low clouds, and a distant island on the horizon.](/images/this-week-in-the-homelab-2026-12-12/isle-of-babel-2-view.png)

## Meridian House

I merged a single visual fidelity PR for [Meridian House](/posts/this-week-in-the-homelab-2026-11-21/#meridian-house), built by OpenAI's new GPT-6.3 Astra model: a layered Earth with clouds and city lights, baked reflections, Cinematic and Showcase graphics presets, and an in-game camera that saves 4K photos.

Here is the lounge before the PR (from November 21):

![Meridian House's orbital lounge before the visual fidelity PR, showing a bare flat ceiling, a rectangular rug and boxy coffee table, simpler potted plants, flat floor tiles, and an earlier Earth backdrop outside the observation windows.](/images/this-week-in-the-homelab-2026-11-21/meridian-house-lounge.jpg)

And the same view after merging it, captured with the new in-game camera:

![Meridian House's orbital lounge after the visual fidelity PR, showing a slatted wood ceiling canopy with glowing ring chandeliers, rounded slate rug and coffee table, detailed leather sofas and potted palms, riveted metal floor tiles with baked reflections, and a brighter layered Earth with dense clouds outside the panoramic windows.](/images/this-week-in-the-homelab-2026-12-12/meridian-house-lounge.jpg)

## Also this week

- Published [How to run local LLMs on a MacBook Pro in 2026](/posts/how-to-run-local-llms-on-a-macbook-pro/).
- Merged `nvbench`, the `O_DIRECT` disk benchmark from last week, into my private scripts repo.
- Upgraded [web-tools](https://github.com/acaylor/web-tools) to Vite 8.4, now that the Rolldown code generation bug that left the app blank on my first attempt no longer reproduces.
- Checked on the k3s containerd AppArmor fix again: k3s merged the bump to containerd `2.3.8` and backported it to the 1.36 and 1.37 branches, but it hasn't shipped in a release tag yet. I expect it in `v1.36.8+k3s1`.

## Updates

[Renovate](/posts/renovate/) merges this week across my private Gitea repos and GitHub:

- In the cluster: kube-prometheus-stack `v94`, Argo CD `3.6.4`, [VersityGW](/posts/replacing-minio-with-versity-gateway/) `1.12.0`, n8n `2.50.8`, and SearXNG `2026.12.6`.
- On GitHub: bundled updates in `web-tools` and `agent-hollow`, plus newer `jdx/mise-action`, shellcheck, and shfmt in `linux_setup`'s CI.

Still waiting on a closer look: the same four major-version bumps from last week (AdGuard Home `v1` across `alpha`, `blackhole`, `rigel`, and `vega`; CloudNativePG PostgreSQL `19`; n8n `v3`; and [Gitea runner](/posts/gitea-actions-runner/) `v6` on `rigel`), plus the Open WebUI Helm chart `v19`.

Also open: Argo CD `3.6.6` in the cluster; Grafana `13.4.0`, Prometheus `3.17.0`, and blackbox-exporter `0.30.0` on `rigel`; Grafana Alloy `1.22.1` on `alpha`, `rigel`, and `vega`; Actual Server `26.12.0` on `vega`; and Fluent Bit `5.2.1` on `blackhole`.

## Next

Next week I plan to:

- Bootstrap `sigma` as the always-on dev host and finish moving `~/sourcecode` to `papa`.
- Join `sigma` to k3s as a GPU agent once `v1.36.8+k3s1` ships the containerd fix.
- Set up a Grafana contact point so the new LLM alerts actually notify me.
- Publish the rex post I mentioned last week, and write up the `llama-server` setup.
