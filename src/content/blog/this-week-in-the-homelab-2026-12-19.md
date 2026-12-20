---
title: 'This week in the homelab- December 19, 2026'
author: aj
date: 2026-12-19
image: /images/this-week-in-the-homelab-2026-12-19/hero.jpg
description: 'Swapping Ollama on papa for an on-demand llama-server, moving my source tree and Hermes Agent, upgrading to AdGuard Home 1.0, weather in Isle of Babel 2, and a redesigned Winding Gallery.'
categories:
  - Homelab
tags:
  - this-week-in-the-homelab
  - homelab
  - kubernetes
  - k3s
  - llama.cpp
  - llm
  - hermes-agent
  - adguard
  - grafana alloy
  - godot
  - three.js
  - renovate
---

[Last week](/posts/this-week-in-the-homelab-2026-12-12/) I replaced Ollama with `llama-server` on `ayymd` and `sigma`. This week I wrote that up in [Replacing Ollama with llama-server across two GPU hosts](/posts/replacing-ollama-with-llama-server/) and retired Ollama on `papa` too, switching to an on-demand `llama-server`. I also finished moving my source tree and agent history to `papa`, got Hermes Agent off NFS, upgraded AdGuard Home to 1.0, merged eight pull requests in Isle of Babel 2, and shipped a redesigned Winding Gallery.

## On-demand `llama-server` on `papa`

`papa` (my RTX 5090 workstation) still ran Ollama and Open WebUI as rootless Podman quadlets (Podman's systemd unit files) that started at login. Neither quadlet was tracked in a repo, and OpenCode on `papa` still pointed at a model (`qwen3.8:27b-256k`) that wasn't in Ollama since it came from me tinkering. Now that `sigma` serves chats for the whole LAN, `papa` only needs a local model now and then, and I'd rather the 32 GB GPU sat empty the rest of the time.

I almost built a systemd template unit per model plus a wrapper script, but `llama-server`'s router mode is much simpler: one `models.ini` preset file, `--models-max 1` to keep a single model loaded, model switching by request name, and `POST /models/unload` (or stopping the unit) to free VRAM. The systemd user unit in [linux_setup](https://github.com/acaylor/linux_setup) binds to `127.0.0.1:8080`, points at `models.ini`, and leaves out `[Install]` so it can't be enabled at login or block suspend.

The router on its own holds no VRAM. The first request that names a model loads it (6.3 seconds to load and reply in testing), and `systemctl --user stop llama-server` returns the GPU to idle in about a quarter of a second, because each model runs as a child process in the unit's cgroup. The generic unit and `models.ini.example` live in `linux_setup`, the real `models.ini` lives in my [dotfiles](/posts/dotfiles-private-repo/) repo, and my agent config repo adds the `llama-server` provider to OpenCode's `home` profile.

The Qwen4-35B-A3B GGUF is 33.75 GiB, larger than the 5090's 32 GiB, but as on `ayymd` and `sigma`, its ~11 GiB Engram lookup table stays out of VRAM (paged lazily from disk). All 42 layers fit in 22.7 GiB of VRAM, with no CPU MoE offload needed.

| `ctx-size` | `llama-server` VRAM | Left for the desktop |
| ---------- | ------------------- | -------------------- |
| 32,768     | 24.0 GiB            | ~7.4 GiB             |
| 131,072    | 26.7 GiB            | ~4.6 GiB             |
| 196,608    | 28.6 GiB            | ~2.5 GiB             |

I went with 131,072 tokens (196,608 left too little room for the desktop), getting about 8,400 tok/s prefill and 195 tok/s decode on an empty prompt (170 tok/s at 111.5K tokens).

With that working, I backed up the quadlet files and Open WebUI's 1.1 GB volume, then removed Ollama and Open WebUI along with their volumes, images, and network. I dropped the one model left in Ollama instead of converting it. That freed about 29 GB of disk, and the GPU now idles at 492 MiB with only the desktop running. I also opened an issue to remove the leftover Caddy sites and DNS rewrites that still point at Ollama and Open WebUI on `papa`.

## Moving my source tree and agent history to `papa`

Last week I cleaned 37.5 GB of build caches out of `ayymd`'s `~/sourcecode` and backed up its home directory. This week I finished the move:

- **Source tree:** `rsync -aHAX` copied 7.1 GB (114 repos) in 27 seconds. A checksum dry run, `git status` comparison, and checks on untracked Terraform state, `.tfvars`, `.env`, and key files all came back clean. I also kept a 3.9 GB archive of the tree on `nas-backup`.
- **Agent history:** because the username and paths match on both hosts, Claude Code's project history came over with `/resume` and project memory intact, along with my Codex, Antigravity CLI, and Pi sessions. I ran the copy from a plain terminal right after a reboot, using a script that refused to start if any agent was still running on either host.
- **OpenCode:** it keeps everything in one SQLite database and both hosts had separate histories, so a plain copy would have overwritten one with the other. I archived `ayymd`'s database separately on `papa` instead. `XDG_DATA_HOME=~/.local/share/opencode-ayymd-archive opencode` opens it.
- **Skills:** `papa` had no agent skills after the move, so I folded `ayymd`'s skills into my agent config repo and removed `ayymd`'s weekly `npx skills update -g -y` timer, which would have kept overwriting them. Updates now go through `./setup skills-update` and a pull request.

A few more `linux_setup` changes came out of keeping the hosts in sync:

- **`dotfiles/sync-public.sh`** copies the app configs I publish (Ghostty, kitty, Neovim, Zed, OpenCode, btop, Zellij) from the committed `HEAD` of the private repos where I keep them. It refuses any file that contains a private IP, a private key, a token-shaped string, or a name from a local deny list of internal hostnames. The Neovim config is now LazyVim, replacing the old NvChad `init.lua`.
- **`nerd-fonts.sh`** installs the Nerd Fonts my Ghostty and Zed configs use on Linux, checking each archive against the release's SHA-256 list.
- **`clean-build-caches.py`** from last week is merged.

## Hermes Agent on local storage

[Hermes Agent](/posts/hermes-agent-on-kubernetes/) 1.0 warns that its `state.db` is WAL-mode SQLite on NFS, where every shared-memory lock is a network round trip and concurrent writers risk silent corruption. Hermes doesn't need a GPU, but `ayymd` has 24 cores and 93 GiB of RAM, so I moved its data volume to `local-path` storage there in two Argo CD pull requests:

1. Scale Hermes to zero and add the new `local-path` PVC. Both the new and old PVCs are marked `Prune=false,Delete=false`, so Argo CD won't delete them.
2. Pin the Deployment to `ayymd` with a `nodeSelector` and the GPU node's toleration (no GPU request), and mount the new volume.

The data couldn't be copied directly between PVCs inside the cluster: `ayymd` can't mount the NFS export, and a `local-path` volume only exists on `ayymd`. Instead, I archived the volume to `nas-backup`, streamed it with `kubectl` into a temporary pod on `ayymd` mounting the new PVC, and extracted it as root to preserve ownership. The `state.db` checksums matched and the SQLite warning is gone. I'm keeping the old NFS volume around until the new one has some mileage on it. Because `local-path` uses `reclaimPolicy: Delete` with no redundancy, a scheduled backup is next.

Version 1.0 also moved idle and daily conversation resets out of core (last week I noted that conversations only reset on `/new` or `/reset`). I reviewed the community session-reset plugin, pinned it to the reviewed commit with auto-update off, and Hermes is back to resetting after a day idle or at 04:00 UTC.

## AdGuard Home 1.0 and Alloy log positions

The AdGuard Home `v1` pull requests had been waiting for a few weeks. Version 1.0 removed deprecated `/control` APIs, and the `adguardhome-sync` container I use to copy settings from `rigel` to the replicas added support for the new schema in `v0.10.0`. I was still on `v0.9.6` because Renovate had never offered an update: it read LinuxServer's `-ls181` tag suffix as a compatibility marker. A `packageRules` entry fixed the versioning, and I rolled them out in order: `adguardhome-sync` `v0.10.3` first, then AdGuard Home on `rigel` (the sync source), then `alpha`, `blackhole`, and `vega`.

The [Grafana Alloy](/posts/grafana-alloy-linux/) `1.23.0` upgrade showed that my Docker hosts never persisted Alloy's storage path. Each time the container was recreated, `loki.source.docker` and `loki.source.journal` lost their read positions and replayed every log from the start. Loki rejected anything older than seven days, dropping about 969,000 entries on `rigel` and 13,000 on `alpha`. Alloy now has a named volume for `/var/lib/alloy/data` on `alpha`, `rigel`, and `vega`. I also replaced the deprecated `env()` with `sys.env()`, since `alloy validate` fails on deprecation warnings even though `alloy run` accepts them.

## Isle of Babel 2

Eight feature pull requests merged in my private [Isle of Babel 2](/posts/this-week-in-the-homelab-2026-11-21/#isle-of-babel-2) GitHub repo this week:

- **Godot 4.8:** the move from 4.7.2 changed nothing visible in my capture diffs, but median frame times on the RTX 5090 at 1080p dropped from 1.15–3.23 ms to 0.85–0.99 ms. Headless runs occasionally print a Jolt physics warning, a known upstream bug.
- **Contact shadows:** Godot 4.8's screen-space contact shadows close the light leaks that shadow maps leave: the strip of sun along a parapet's foot, slivers under the roof merlons, and lit flagstone joints. They cost 0.04–0.05 ms of GPU time.
- **Graphics presets:** Low targets 30 fps on a Steam Deck, Medium 60 fps at 1440p on an RTX 4060, and High 60 fps at 4K on an RTX 4070. I don't own those cards, so I measured on the 5090 and a Radeon 610M iGPU (about a third of a Deck's throughput) and estimated the rest. On my M5 Pro MacBook Pro, High runs at 9.1–11.5 ms per frame at 1440p, well within a 60 fps budget. Every preset keeps an 8192×8192 sun shadow map, because at 4096×4096 the shadows at the player's feet disappear.
- **Backdrop budget:** this closes the issue from last week. Instead of a flat triangle count, the island, sea, and clouds are now budgeted by what each viewpoint draws: 2 million triangles on Low and Medium, 4 million on High. Most of the backdrop's triangle count turned out to be shadows (around 800,000 triangles in the sun's four shadow cascades against about 210,000 on screen), and each extra million costs 0.15–0.19 ms on the 5090.
- **Save and continue:** the game autosaves atomically to versioned JSON every 30 seconds and on window close or focus loss. It records the last safe floor rather than a mid-fall position, so continuing can't drop you off a balcony.
- **Unsigned builds:** export presets and a build script that produce Linux, Windows, and universal macOS zips from Linux, with Godot applying the ad-hoc signature Apple Silicon requires. Pushing a version tag publishes them as a pre-release. I've only tested the Linux build so far.
- **Day and weather:** a 20-minute day from morning to evening, with the weather drifting between sun, overcast, and a sea of cloud below the summit. The wind moves the clouds and bends the brazier flames and sparks. The whole sky is computed from a seed and elapsed playtime, so it continues from a save and can be reproduced from a bug report. Redrawing the sky's lighting (radiance) map takes 3.8 ms on the iGPU, so the sky only updates once a second while the sun moves every frame.
- **Stair walls:** climbing while pressed against a wall could stop the player dead, because Godot's guard against corner jitter fired every frame where a ramp met a wall. A collision shape cast now limits that guard to overhanging walls, and the remaining stutter in my turret sprint test turned out to be the test harness sampling too far ahead.

Here are all three weather states at each time of day from the same viewpoint on the upper gallery:

![A three-by-three grid of Isle of Babel 2 captures from the same upper gallery viewpoint over a limestone parapet. Rows show sun, overcast, and a sea of cloud below the summit; columns show morning, afternoon, and evening. Sun shows green island slopes, a turquoise shoreline, and scattered white clouds; overcast greys the sky and dims the island; the sea of cloud hides everything but the dark basalt ridges under a clear sky, turning warm and pink by evening.](/images/this-week-in-the-homelab-2026-12-19/isle-of-babel-2-weather-states.jpg)

The wind changes with the weather, and the brazier flames lean with it:

![Three close-ups of the same iron brazier on a stone terrace in Isle of Babel 2, labeled sun at 2.4 m/s, overcast at 5.3 m/s, and cloud below at 1.0 m/s. The flames lean hardest under the grey overcast sky and stand nearly upright above the sea of cloud.](/images/this-week-in-the-homelab-2026-12-19/isle-of-babel-2-brazier-wind.jpg)

## Meridian House

I moved [Meridian House](/posts/this-week-in-the-homelab-2026-11-21/#meridian-house)'s models, textures, reflection maps, and master `.blend` file into Git LFS. I backed up the full repository first, including Gitea's hidden refs for merged pull requests, rewrote `main` with `git lfs migrate import --everything`, and checked that all 666 pointer files matched the SHA-256 hashes of the files they replaced. A fresh clone is now 1.8 MB of Git history plus 226 MB of LFS files, down from 330 MB of history.

The headless walkthrough test now runs in Gitea Actions under Godot 4.8 on every pull request. Gitea reads `.github/workflows` when there's no `.gitea/workflows` folder, so the same workflow works on GitHub too. Another PR cleaned up clipping and misplaced fixtures across the station, rebuilt all 18 reflection maps, and refreshed the README screenshots. The garden and utility room still run slower than the other rooms on my M5 Pro (82 fps on the Balanced preset against 103–121 elsewhere), so I opened an issue to profile them.

## The Winding Gallery 0.8.0

[The Winding Gallery](/posts/the-winding-gallery/), my endless 3D photo gallery, got a visual overhaul in `v0.8.0`, now up on npm and the [live site](https://acaylor.github.io/the-winding-gallery/).

Here is the start of the walk before the redesign:

![The Winding Gallery before the redesign: a plain stone walkway under a dim, hazy night sky with sparse stars, one bronze street lantern, bare floating rocks with a few pine trees, a simple arch in the distance, and the edge of a gold-framed photo on the right.](/images/this-week-in-the-homelab-2026-12-19/winding-gallery-before.jpg)

And the same spot after it, with the same eight sample photos:

![The Winding Gallery after the redesign: a winding stone path lined with glowing footlights and purple flowers under a twilight sky with the Milky Way and a bright full moon. A floating castle observatory with a waterfall sits on the left, paper lanterns drift over a sea of pink and violet clouds, a lantern-lit arch spans the path ahead, and a gold-framed sunset photo on a pedestal faces the visitor on the right.](/images/this-week-in-the-homelab-2026-12-19/winding-gallery-after.jpg)

- **Twilight scene:** replaced the dim night sky with twilight, the Milky Way, a full moon, lavender fog, and a pink-and-violet cloud sea. Along the path I added a floating observatory with a waterfall, a lantern-lit arch, and drifting paper lanterns.
- **Blender source:** the observatory, star dial, arch details, footlights, and planting come from an editable Blender scene and a rebuild script. Rebuilding the 15-part GLB in Blender 5.3.1 produces an identical file hash. If a mesh fails to load, the surrounding scenery is skipped and the walk still works.
- **Lighting:** reworked sky reflections, moonlight, fog, and local lights. The low-quality setting keeps the lantern light, and the renderer caps its pixel count and skips a frame if the previous one is still in flight.
- **Entrance:** the page now opens onto a live view of the gallery, with the first photograph facing you and buttons to enter or start the guided tour.
- **Touch:** added swipe to move, tap to view a photo, and fullscreen mode. A tap during the tour stops it, and the next tap opens the photo.
- **Demo paintings:** bundled six public-domain Monet paintings for fresh installs without a photo folder (or any time via `?demo`), plus credits for the paintings, NASA's lunar map, and the fonts.

The package grew from about 8.1 MB to 11.4 MB, which I'm fine with for now.

![The lantern-lit arch in The Winding Gallery: a dark wooden arch studded with glowing diamond lights and hanging lanterns frames the stone path, with a framed photo on a pedestal beyond it, purple flowers along the edges, and the full moon over a sunset sea of clouds.](/images/this-week-in-the-homelab-2026-12-19/winding-gallery-arch.jpg)

## Also this week

- Published [Replacing Herdr with Rex across Mac, iOS, and Linux](/posts/replacing-herdr-with-rex/) and [Replacing Ollama with llama-server across two GPU hosts](/posts/replacing-ollama-with-llama-server/).
- Released [web-tools](https://github.com/acaylor/web-tools) `v0.3.1` with Tiptap 3, Monaco 0.58, `crypto-js` replaced by `crypto-es`, and Plausible analytics removed. `v0.3.0` never shipped because Vite hung under QEMU during the arm64 Docker build. The build stage now runs once natively, since the output is just static files.
- Added a Caddy route for `kvm-sigma` ahead of moving the IP KVM (formerly `kvm-gamma`) and a USB ATX power control board onto `sigma`.
- Sector Zero, my terminal dashboard, got an advisories view: warning and notice counts sit beside the clock on every tab, and <kbd>a</kbd> opens the full list.
- Started `binary-clock`, a small benchmark for AI agents to create a binary clock in the terminal. I intend to explore model evaluations using this as a test.
- Updated Node to `26.15.1` (for CVE-2026-143945, a `JSON.parse()` memory corruption bug) in [Agent Hollow](/posts/agent-hollow/), a Grafana example app, and my private `homelab-manager` web app.
- Switched my `work` agent profile's default model for Codex, OpenCode, and Pi to GPT-6.3 Astra.
- On this blog, drafts now show up in the dev server with status markers, and thumbnails get content-hashed names so they can be cached forever.
- k3s `v1.36.8+k3s1` shipped on December 16 with containerd `2.3.8`, the fix for the AppArmor bug I've been waiting on.

## Updates

[Renovate](/posts/renovate/) merges this week across my private Gitea repos and GitHub:

- In the cluster: Argo CD `3.6.7`, kube-prometheus-stack `96.3.0`, the Open WebUI Helm chart `v19`, Alloy chart `1.17.0`, CloudNativePG chart `0.30.0`, and SearXNG `2026.12.16`.
- On the Docker hosts: AdGuard Home `v1` on `alpha`, `blackhole`, `rigel`, and `vega`; Grafana Alloy `1.23.0` on `alpha`, `rigel`, and `vega`; Grafana `13.4.0` and [Gitea runner](/posts/gitea-actions-runner/) `v6` on `rigel`; and Gitea `28.5.0` on `vega`.
- On GitHub: Node `26.15.1` in `agent-hollow`, Blender `5.3.1` in Isle of Babel 2, and Renovate onboarding plus GitHub Actions bumps in my agent config and notes repos.

Still waiting: two of last week's major-version bumps (CloudNativePG PostgreSQL `19` and n8n `v3`). Also open: n8n `2.50.16`, the VersityGW chart `0.4.15`, and kubeview `2.2.2` in the cluster; Prometheus `3.17.0` and blackbox-exporter `0.30.0` on `rigel`; Actual Server `26.12.0` and Kanboard `1.2.59` on `vega`; and Fluent Bit `5.2.2` on `blackhole`.

## Next

Next in the homelab I plan to:

- Upgrade k3s to `v1.36.8+k3s1`, then join `sigma` as a GPU agent.
- Bootstrap `sigma` as the always-on dev host, and set up Wake-on-LAN and idle suspend for `papa`.
- Add a scheduled backup for Hermes Agent's new local volume and set up a Grafana contact point for the LLM alerts.
- Run the first manual release build for Isle of Babel 2, test the Windows and macOS zips, and start on the title and pause menus.
