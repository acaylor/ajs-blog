---
title: 'This week in the homelab- Holiday special, December 26, 2026'
author: aj
date: 2026-12-27
image: /images/this-week-in-the-homelab-2026-12-26/hero.jpg
description: 'A Christmas special: one prompt and two AI models build a multiverse train ride to the North Pole in Godot and Unreal Engine, plus a new Rust sync tool and a freshly bootstrapped sigma.'
categories:
  - Homelab
tags:
  - this-week-in-the-homelab
  - homelab
  - christmas
  - godot
  - unreal engine
  - blender
  - ai
  - rust
  - renovate
---

Merry Christmas and happy holidays! [Last week](/posts/this-week-in-the-homelab-2026-12-19/) was a long list of migrations and upgrades. This week the infrastructure mostly got left alone, and `papa` (my RTX 5090 workstation) spent Christmas rendering trains.

I started two 3D games in parallel from the same prompt to see how GPT-6.3 Astra compares to Claude Opus 5.6: Polar Multiverse Express, about a magical train that visits the North Pole across different universes. Opus went with Godot, and Astra ended up in Unreal Engine 5. I also wrote a small Rust tool to keep my source tree in sync and used it to set up `sigma` as a dev host.

## One prompt, two trains

The prompt is a reimagining of The Polar Express, split into two phases because I wanted to see prototypes in a browser before committing to any game engine:

1. **Prototype:** model a single train car interior with seats, windows, luggage racks, wood paneling, and brass fixtures, show it in a browser, then stop and wait for my review.
2. **Full game:** a moving train, several universes, passengers to help, and an arrival at the North Pole. It has to run on Linux with real GPU acceleration and be tested before the model calls it done.

I saved the prompt on the evening of December 22. By the 26th there were two builds:

|            | Claude Opus 5.6                                                    | GPT-6.3 Astra                                                   |
| ---------- | ------------------------------------------------------------------ | --------------------------------------------------------------- |
| Engine     | Godot 4.8                                                          | Unreal Engine 5.9                                               |
| Gameplay   | conductor granting wishes and letting passengers off at their Pole | walking four cars and matching photographs to passing landmarks |
| Passengers | 10 characters aboard the train                                     | 4 travelers, seen through photographs (no character models yet) |
| Worlds     | Broken Moon, Neon Pole, Verdant Pole, Stopped Sea, and Ember North | Winterhaven, Neon Meridian, the Verdant Sea, and Cinder Glacier |
| Finale     | True North                                                         | the North Pole                                                  |
| Length     | about 30 minutes                                                   | a 16-minute loop, plus the finale                               |
| Runs as    | a single 5.2 GB Linux executable                                   | a development build using the local engine                      |

Both models independently landed on a snowy village, a neon city, a jungle, and somewhere with lava. Both repos are private on my Gitea server for now.

## The Godot train

Opus picked Godot, probably because it was already installed on `papa`. In its version, ten lost passengers hold tickets that only say HOME. You grant each one a small wish, work out from their stories which Pole they belong to, punch the ticket, and let them off at the right platform.

![The passenger saloon in the Godot version of Polar Multiverse Express: polished wood paneling, green quilted seats with lace headrest covers, a patterned aisle carpet, brass luggage racks, and a painted ceiling, with a red toy robot and a diver in a copper helmet among the seated passengers.](/images/this-week-in-the-homelab-2026-12-26/godot-saloon.jpg)

A few of the characters Claude came up with:

- **Professor Strix**, an owl astronomer whose chart of the Moon went out of date in a single night.
- **Tock**, a clockwork toy with a lost key who speaks in capital letters. In the lava world: "THE FLOOR IS LAVA. THIS IS NOT A GAME."
- **Dr. Puddle**, a tree-frog botanist who has never needed a coat.
- **Captain Brine**, a deep-sea diver whose ship is stuck halfway up a frozen wave. His fish is named Albert and takes marshmallows in his cocoa.
- **Clinker**, a lump of coal who would like to be a present.

Each passenger you bring home gives you a bell with one note of a tune. A wrong Pole does no harm: they come back aboard and the loop comes around again.

![First-person view of the conductor's white-gloved hands punching a ticket for Professor Strix, an owl in a blue cap, with jungle passing by the train windows.](/images/this-week-in-the-homelab-2026-12-26/godot-ticket-punch.jpg)

Models, textures, lighting, music, and voices are all generated by Blender and Python scripts in the repo. The build went one world at a time, with a playtest from me before each merge:

- **December 24:** the first full loop with the jungle approved, then new ice and lightning for the Stopped Sea, then the Broken Moon with a cratered moon in 53 pieces and snow-covered spruce.
- **December 25:** Ember North, a glassblowers' town in a lava field with its own volcano, a red moon, and two new passengers. The snowmen got knitted scarves, and two potted Christmas firs replaced the palms in the observation car.
- **December 26:** animated hands for the conductor, so feeding the stove, pouring cocoa, and pulling the whistle cord all respond. A new locomotive, No. 90 "North Star", is on a branch and appears in some of these screenshots.

![A two-by-two grid of stations in the Godot version. Top left: a toy robot on a rainy neon city platform. Top right: a green North Pole Verdant sign in front of a jungle with a town built into a great tree. Bottom left: a diver on a pier beside frozen turquoise crystals and a red-and-white striped lighthouse under lightning. Bottom right: dark cottages with strings of lights and a glowing glass Christmas tree.](/images/this-week-in-the-homelab-2026-12-26/godot-worlds.jpg)

The repo also has a test kit. The game can play an entire voyage by itself at 24× speed and report PASS or FAIL, and a flag makes it punch one wrong ticket first. Other scripts walk every platform, look for gaps where the outside of the train shows inside, and measure frame times.

![A snowman in a top hat and red knitted scarf on the Broken Moon platform in the Godot version, beside a blue North Pole sign, with lit cottages, passengers, and the train under a green and purple aurora.](/images/this-week-in-the-homelab-2026-12-26/godot-broken-moon.jpg)

## The Unreal train

Astra started with a browser prototype and then built a standalone C++ and OpenGL renderer, which would have meant implementing a lot of things by hand that Unreal Engine 5 already provides. I had also never used Unreal and wanted to see how Astra would do with it, so it moved there.

Every clock on this train reads 11:55 p.m. You walk through four cars, find four photographs, and punch each traveler's ticket when the landmark from their world passes the window. Then you ring the bell in the wreath to leave the loop for the North Pole, where the tree at the top of this post is waiting.

![The Solstice Observatory car in the Unreal version, with a glass roof, green tufted benches, brass telescopes, a celestial globe, garlands with lights, and a snowy forest outside.](/images/this-week-in-the-homelab-2026-12-26/unreal-observatory.jpg)

- **Worlds:** Winterhaven was playable at noon on December 24, and Neon Meridian, the Verdant Sea, Cinder Glacier, and the North Pole were all in by 11:10 that night.
- **Lighting:** Christmas Day went to hardware Lumen (Unreal's ray-traced global illumination) and scanned surface materials across all five landscapes.
- **Locomotive:** No. 1155 is a 4-6-2 whose rods and valve gear are driven by the distance the wheels travel, with four exhaust beats per turn. Snow that collects on the running board in Winterhaven melts into rain streaks in Neon Meridian, and ash settles on it at Cinder Glacier.

![Locomotive No. 1155 in the Unreal version, a dark steam engine with a red number plate and brass headlamp, standing under a steel and glass station roof with string lights and an aurora outside.](/images/this-week-in-the-homelab-2026-12-26/unreal-locomotive.jpg)

At native 4K on the RTX 5090, the five window views averaged 69.6 to 78.6 fps, while an earlier build standing beside the locomotive averaged 53.9. Those are short 900-frame runs, so I don't know yet how the full loop holds up.

![A two-by-two grid of views from the train window in the Unreal version. Top left: a snowy alpine village with a lit clock tower at night. Top right: a neon harbor city with pink and blue towers joined by a clock. Bottom left: waterfalls dropping into a turquoise jungle lagoon. Bottom right: a red ship below a blue glacier with an erupting volcano behind it.](/images/this-week-in-the-homelab-2026-12-26/unreal-worlds.jpg)

A few things I ran into on the Unreal build:

- **Parallax in motion:** Instead of building a 3D landscape, Astra generated a 2D image and slapped it on the horizon, so the background looked like a flat painting. It was kind of amusing, but also annoying that I had to explain why this was unacceptable.
- **Floating rocks:** A rock can sit at the mathematically correct height and still float above the rendered ground mesh. A test now verifies all 8,937 loose stones against the triangle each one rests on.
- **Captured video vs. real-time fps:** A 60 fps video says nothing about performance. The video recorder takes as long as it needs for each frame, so frame rates have to be benchmarked separately.

## Where both stand

Right now, the Opus/Godot version is a fully playable game, and the visuals are good enough that I could stop working on it whenever. The Astra/Unreal version has more impressive landscapes and buildings, but it's barely playable: the characters aren't implemented yet, and the controls are still in rough shape.

I still don't know where that gap comes from: whether it's Astra struggling with Unreal Engine, whether the engine isn't capable of producing what I expect here, or whether Opus is just better at the whole process even with a less powerful engine like Godot.

## Grove: syncing my source tree

After moving my source tree to `papa` last week, I wanted a safe way to keep it in sync across machines. `grove` is a small Rust CLI, private on Gitea, that reads a catalog of 84 repos and works through the system `git`, so my SSH config and credential helpers still apply.

`grove sync` only prints a plan until you add `--apply`. Even then, it does two things: clone a repo that's missing, or fast-forward a clean branch. Anything with local changes, unpushed commits, or an unexpected remote is skipped with a reason. It also regenerates the `MANIFEST.md` files that list what lives where. Machine profiles like `minimal` and `linux-desktop` keep GPU and Windows repos off hosts that don't need them.

## `sigma` joins the dev hosts

`sigma` (my RTX 3090 host) was the first real test. It started the day after Christmas with no Git and no source tree:

- The [linux_setup](https://github.com/acaylor/linux_setup) workstation bootstrap installed or confirmed 29 Ubuntu packages and 73 `mise` tools. A second run changed nothing.
- `grove` cloned 76 repos (about 2.5 GiB), and all 495 Git LFS files passed their checksums.
- One snag: over SSH, `gh` and `tea` waited on a desktop keyring prompt that nobody could see, which stalled the first LFS download. I have a fix for `git-config.sh` working on `sigma`, but it still needs to be committed to `linux_setup`.

I still haven't tested `grove` on macOS or from outside my LAN.

## Also this week

- Opened a pull request for [ajsTheme](https://github.com/acaylor/ajsTheme), my old Hugo theme, that adds an example site with CI checks for HTML and links, and fixes the markup and RSS problems those checks found.
- Added a script to `linux_setup` that removes old Fedora kernels.
- Reworked [dockertest](https://github.com/acaylor/dockertest) into a multi-stage build.
- Started moving my smaller Node projects from npm to pnpm.
- Put my self-hosted [Renovate](/posts/renovate/) config in its own Gitea repo.
- Drafted the next phase of `homelab-manager` (my private homelab dashboard): links from an app's summary straight to the right Grafana view.

## Updates

[Renovate](/posts/renovate/) merges this week across my private Gitea repos and GitHub:

- In the cluster: kube-prometheus-stack `96.10.0`, cert-manager `v1.22.0`, Headlamp chart `0.47.0`, Open WebUI chart `19.3.0`, VersityGW chart `0.4.16`, kubeview `2.2.2`, and SearXNG `2026.12.26`.
- On `rigel`: Prometheus `3.17.0`, Grafana `13.4.1`, and `adguardhome-sync` `v0.10.4`.
- On GitHub: Go `1.27.5` in `hass-poller`.

Still waiting: CloudNativePG PostgreSQL `19`, n8n `v3`, and n8n `2.50.20` in the cluster; AdGuard Home `1.0.3` and cAdvisor `0.62.0` on `alpha`, `blackhole`, `rigel`, and `vega`; blackbox-exporter `0.30.0` on `rigel`; Actual Server `26.12.0` and Kanboard `1.2.60` on `vega`; and Fluent Bit `5.2.2` on `blackhole`.

## Next

After the holidays I plan to:

- Upgrade k3s, then join `sigma` as a GPU agent.
- Set up Wake-on-LAN and idle suspend for `papa`, now that `sigma` is ready as a dev host.
- Add a scheduled backup for Hermes Agent's local volume and a Grafana contact point for the LLM alerts.
- Test `grove` on my MacBook Pro.

Happy holidays, and see you in the new year!
