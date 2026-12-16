---
title: 'Replacing Herdr with Rex across Mac, iOS, and Linux'
author: aj
date: 2026-12-16
image: /images/replacing-herdr-with-rex/hero.jpg
description: 'Moving from Herdr to Rex for multi-host terminals and coding agents across macOS, iOS, iPadOS, and Linux, including Lua keybinding migration, port forwarding, and agent skills.'
categories:
  - AI
  - Homelab
tags:
  - rex
  - herdr
  - ai
  - terminal
  - claude-code
  - codex
  - opencode
  - pi
  - macos
  - linux
  - developer tools
---

In [Herdr desktop across three machines](/posts/herdr-desktop-app/), I tried Herdr's desktop and mobile apps alongside the original TUI and came away on the fence. The split between Herdr TUI and `herdr-core` meant two separate runtimes that couldn't share live sessions, and I still wasn't convinced the desktop app was worth leaving the TUI behind.

A few weeks later, I tried [Rex](https://www.superlogical.com/rex/) (`1.0.1`), and it replaced Herdr completely. I don't miss Herdr at all. Because macOS is my primary client OS and I also use an iPhone and iPad, Rex fits the way I actually work across my machines: one native client on Apple devices, persistent servers on my Mac and Linux hosts, smooth agent tracking and launching across all of them, and built-in port forwarding.

The one real gap is Linux desktop support. Right now Rex's graphical clients are Apple-only, so when I sit directly in front of a Linux workstation I don't have the same native app.

![Rex logo](/images/replacing-herdr-with-rex/rex-logo.svg)

## Why Rex replaced Herdr

Herdr solved a real problem for me when I wrote [Managing multiple AI agents with Herdr](/posts/agent-orchestration-with-herdr/), but once I started working across multiple hosts and devices, friction crept in:

- **One runtime instead of two.** With Herdr, TUI sessions stayed trapped in the TUI server while the desktop and mobile apps talked to `herdr-core`. Rex has a single server model everywhere: macOS, Linux, and mobile all attach to the same sessions. I am not a fan of the direction Herdr is heading. I have seen zero updates to the TUI, and I don't understand why they didn't settle on one server runtime the way Rex did.
- **Native feel on macOS, iOS, and iPadOS.** Rex's client is built on `libghostty` (the same core behind [Ghostty](/posts/ghostty/)). Scrolling, splits, and switching between local and remote hosts feel smoother than anything I got out of Herdr, and the iOS and iPadOS apps are genuinely comfortable to use rather than a fallback.
- **One place to track and launch agents across hosts.** From one sidebar I can check on running sessions, open a new shell, or kick off Claude Code, Codex, OpenCode, Pi, or Antigravity CLI on whichever machine has the repo or GPU I need.
- **Port forwarding built into the session layer.** When it works, forwarding a dev server or local service from a remote Linux box back to my MacBook is much less fussy than juggling separate `ssh -L` tunnels.
- **Who is behind Rex.** The founder of the company behind Rex created Ghostty, and before that founded HashiCorp (Terraform, Packer, Vault, Nomad). The first version of Rex provides a terminal-based multiplexer, but their long-term goal is to provide an application platform where GUI apps can run inside the Rex multiplexer.

## How my machines fit together

Rex splits into a background server (which owns shells, tabs, panes, and scrollback) and thin clients that attach locally or over SSH. Closing the Mac app, putting the laptop to sleep, or switching to an iPad leaves every process running on its host.

My daily layout spans four machines:

| Host       | OS     | Role                                            |
| ---------- | ------ | ----------------------------------------------- |
| MacBook    | macOS  | Primary Rex client plus local Rex server        |
| `macdaddy` | macOS  | Always-on Mac mini running a Rex server         |
| `ayymd`    | Ubuntu | GPU host and Linux dev box running a Rex server |
| `papa`     | Fedora | RTX 5090 workstation running a Rex server       |

On macOS, installing the Rex app starts a local server automatically. On the Linux hosts, I added small repo setup scripts to [linux_setup](https://github.com/acaylor/linux_setup) so the server stays updated through the system package manager instead of a curl-pipe-shell installer. The fact that Superlogical is providing Linux package repos for version 1 is also a signal to me that this project is better maintained than Herdr.

For Ubuntu and Debian (`debian-setup-rex.sh`), it configures Superlogical's signed APT repository with an explicit pin:

```bash
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://pkgs.superlogical.com/rex/keys/rex-archive-keyring.gpg \
  | sudo install -m 0644 /dev/stdin /etc/apt/keyrings/rex-archive-keyring.gpg
printf 'Types: deb\nURIs: https://pkgs.superlogical.com/rex/apt\nSuites: stable\nComponents: main\nSigned-By: /etc/apt/keyrings/rex-archive-keyring.gpg\n' \
  | sudo install -m 0644 /dev/stdin /etc/apt/sources.list.d/rex.sources
printf 'Package: rex\nPin: origin pkgs.superlogical.com\nPin-Priority: 1001\n' \
  | sudo install -m 0644 /dev/stdin /etc/apt/preferences.d/rex
sudo apt-get update && sudo apt-get install --allow-downgrades rex
```

And for Fedora (`fedora-setup-rex.sh`), it writes the signed DNF repo file directly:

```bash
sudo install -m 0644 /dev/stdin /etc/yum.repos.d/rex.repo <<'REPO'
[rex]
name=Rex (stable)
baseurl=https://pkgs.superlogical.com/rex/rpm/stable/$basearch
enabled=1
gpgcheck=1
repo_gpgcheck=1
gpgkey=https://pkgs.superlogical.com/rex/keys/rex.asc
REPO
sudo dnf install --assumeyes rex
```

You can also bootstrap a remote machine from the CLI with `rex server install ssh://HOST` and register hosts with `rex hosts add LABEL ssh://HOST`. Once added, every host shows up in the sidebar together:

![Rex on macOS showing local and remote sessions for This Mac, Macdaddy, and Ayymd in the sidebar, with an Antigravity CLI session editing a blog post in the main pane.](/images/this-week-in-the-homelab-2026-12-05/rex-sidebar-sessions.png)

When I want more screen space, I hide the sidebar and work in splits just like a standard multiplexer:

![Rex on macOS in a three-pane split layout without the sidebar: zsh running glab on the left, a blog repo shell top right, and Yazi browsing the repository bottom right.](/images/this-week-in-the-homelab-2026-12-05/rex-split-panes.png)

## Using Rex on iOS and iPadOS

The iPhone and iPad apps connect to the same Rex servers, so checking in away from my desk feels like a continuation of the same workspace rather than a separate mobile client. Opening the app shows every host and session in one list, with icons and notification dots indicating which coding agent or shell is running in each tab:

![Rex on iOS listing remote hosts and sessions across Macdaddy and Papa, showing Mise on Macdaddy and zsh, a Claude session with a notification badge, btop, and a Codex session on Papa.](/images/replacing-herdr-with-rex/rex-ios-sessions.png)

Tapping into a session opens the live terminal with a touch bar for modifier keys, tab, and arrow navigation right above the keyboard. It is easy to review an agent's last reply, ask for a quick follow-up, or push a change straight from a phone:

![Rex on iOS attached to a live Codex session running GPT-6.3-Astra on Papa, showing a follow-up prompt updating a pull request screenshot above Rex's custom modifier and arrow toolbar.](/images/replacing-herdr-with-rex/rex-ios-codex-session.png)

## Port forwarding

One feature I didn't realize I would rely on as much is `rex forward`. When I'm running a local preview server, a web UI, or a tool bound to `127.0.0.1` on `ayymd` or `papa`, Rex can forward TCP ports and Unix sockets over the existing server connection without opening another SSH terminal:

```bash
# Forward a remote port and open it locally
rex -S papa forward open 4321

# Keep a port forward running until interrupted
rex -S ayymd forward new 8080:127.0.0.1:8080

# List or close active forwards
rex forward ls
```

There is also `rex forward ssh-agent` for forwarding the local SSH agent into a remote session and `rex open` for opening URLs or files back on the client machine. When port forwarding works, it's fantastic: spin up a dev server on a Linux box, open it on the MacBook, and never touch firewall rules or manual SSH tunnel flags. It hasn't been 100% glitch-free for me yet, so I still keep plain SSH in mind as a fallback, but when it behaves it saves a lot of friction.

## Bringing my Zellij and Herdr keybindings into Lua

Switching terminal multiplexers usually hurts for a week while your fingers fight the new defaults. Rex's configuration lives in `~/.config/rex/init.lua`, and because it's Lua with programmable modes and custom actions, I was able to bring both my Herdr session bindings and my Zellij modal bindings over directly.

For switching sessions, I kept Herdr's <kbd>Ctrl</kbd>+<kbd>b</kbd> prefix, with a double-tap passthrough for programs that expect <kbd>Ctrl</kbd>+<kbd>b</kbd>:

```lua
rex.bind("ctrl+b>left", "session.previous")
rex.bind("ctrl+b>right", "session.next")
rex.bind("ctrl+b>ctrl+b", "pane.send_key", { key = "ctrl+b" })
```

For everything else (panes, tabs, resizing, moving, scrolling, and a `locked` passthrough mode), I recreated my Zellij workflow with exclusive modes and a small `then_normal` helper action that runs a command and drops back to normal mode:

```lua
rex.action{
  name  = "then_normal",
  title = "Run an action and return to normal mode",
  args  = { action = "string", args = "object?" },
  run   = function(ctx, args)
    rex.client.queue(args.action, args.args or {})
    rex.client.queue("client.mode.exit_all")
  end,
}

for _, m in ipairs({ "pane", "tab", "resize", "move", "scroll", "session" }) do
  rex.mode(m, { exclusive = true })
end

-- Example bindings inside pane mode (entered with Ctrl+p)
rex.bind("pane/d", "then_normal", { action = "pane.split", args = { direction = "down" } })
rex.bind("pane/r", "then_normal", { action = "pane.split", args = { direction = "right" } })
rex.bind("pane/f", "then_normal", { action = "pane.zoom" })
rex.bind("pane/x", "then_normal", { action = "pane.close" })
```

Having <kbd>Alt</kbd>+<kbd>h</kbd>/<kbd>j</kbd>/<kbd>k</kbd>/<kbd>l</kbd> move pane focus, <kbd>Ctrl</kbd>+<kbd>p</kbd> open pane mode, <kbd>Ctrl</kbd>+<kbd>t</kbd> open tab mode, and <kbd>Ctrl</kbd>+<kbd>g</kbd> lock keys through to the inner app made the switch almost painless. It also replaced the old Herdr remote-keybindings workaround I hit over SSH, since key handling lives cleanly in one place.

## Giving coding agents access to Rex

Where Herdr focused mostly on observing agents from the outside, Rex also exposes a full CLI (`rex run`, `rex split`, `rex capture`, `rex send`, `rex wait`, `rex events`) and a built-in `rex skill` command to wire agents into it:

```bash
rex skill setup
rex skill status
```

On my MacBook, `rex skill status` currently installs the skill across all four coding agents I use, with startup hooks where the agent supports them:

| Agent       | Skill | Session hook                    |
| ----------- | ----- | ------------------------------- |
| Claude Code | Yes   | Yes (`~/.claude/settings.json`) |
| Codex       | Yes   | Yes (`~/.codex/hooks.json`)     |
| OpenCode    | Yes   | Unsupported                     |
| Pi          | Yes   | Unsupported                     |

The skill itself is a tiny stub that calls `rex __internal skill` so updates to Rex automatically keep the agent's instructions in sync with the installed CLI. This is a better approach than Herdr, where you have to keep a skill file up to date. When an agent runs inside a Rex pane, Rex sets `$REX_BLOCK` so the agent knows which session and pane it owns and can open a split for a dev server, inspect logs in another pane, or target a remote host with `rex -S HOST` without brittle screen-scraping.

## What is still missing

My only real complaint so far is the lack of a Linux desktop client. Right now Rex's apps are macOS, iOS, and iPadOS only. Since macOS is my primary client and I spend plenty of time checking in from an iPhone or iPad, that works for most of my week. When I do sit directly at `papa` on Fedora, though, I can't open a native Rex client and attach to the same sessions the way I can from my MacBook; I'm back to a regular terminal on Linux while Rex runs headless as a server. That's honestly not a big tradeoff when I am sitting at my desktop anyway. Ghostty is still working well when I am local.

Port forwarding is also great when it connects cleanly, though I've seen occasional hiccups where it needed a retry. Both feel like early-1.0 rough edges rather than design flaws.

## Closing thoughts

I was unsure about leaving Herdr's TUI when I wrote the Herdr desktop post in November. Rex settled that quickly. Having one native client across macOS, iOS, and iPadOS that talks to the same persistent server on every Mac and Linux machine I own is the smoothest multi-host terminal and agent setup I've used. Once a Linux desktop client lands, I won't have any reason to keep a separate desktop terminal workflow on my workstations either.

I am betting that Rex will continue to evolve into an application platform that makes working across multiple computers delightful instead of annoying.

## Related posts

- [Herdr desktop across three machines](/posts/herdr-desktop-app/)
- [Managing multiple AI agents with Herdr](/posts/agent-orchestration-with-herdr/)
- [Ghostty](/posts/ghostty/)
- [This week in the homelab- December 5, 2026](/posts/this-week-in-the-homelab-2026-12-05/)

## Sources

- [Rex by Superlogical](https://www.superlogical.com/rex/)
- [Rex documentation](https://www.superlogical.com/rex/docs/installation)
- [linux_setup repository](https://github.com/acaylor/linux_setup)
