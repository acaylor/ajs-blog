---
title: What 20 years of strategy games taught me about agentic development
author: aj
date: 2026-12-05
image: /images/strategy-games-and-agentic-development/hero.jpg
description: 'How thousands of hours in Civilization, Total War, Age of Empires, StarCraft, Stellaris, and Factorio map surprisingly well to coordinating AI coding agents.'
categories:
  - AI
  - Software Development
tags:
  - ai
  - agentic-development
  - strategy-games
  - factorio
  - developer tools
---

For the past 20 years, I've spent thousands of hours playing strategy games. The _Civilization_ series, _Total War_ campaigns, _Age of Empires_, _StarCraft_, _Stellaris_, and [_Factorio_](/posts/factorio/) have eaten up more evenings and weekends than I care to count.

For most of my career as a software engineer, those games felt completely separate from my day job. They were how I unwound after spending the day writing code, debugging services, and keeping infrastructure running.

Over the last couple of years, though, my workflow has shifted from writing every line of code myself to [coordinating multiple AI coding agents](/posts/ai-mid-2026/). Somewhere along the way, the work started feeling oddly familiar. Running several agents at once feels much closer to playing a strategy game than traditional single-threaded coding. I spend less time swinging the sword or mining the ore by hand and more time managing attention, queues, fog of war, and work that keeps moving while I'm looking somewhere else.

## StarCraft and Age of Empires: macro, micro, and scouting

One of the first lessons _StarCraft_ and _Age of Empires_ beat into you is that attention is a finite resource.

New players lose because they stare at a single skirmish. They micro a small group of units back and forth while their economy stalls, villagers sit idle, and production queues run dry. Stronger players separate **macro** (keeping the economy growing, expanding on time, keeping production moving) from **micro** (stepping in directly when a specific fight actually decides the match).

Working with multiple coding agents fails in the exact same way. When I sit in one terminal watching an agent stream tokens line by line, I'm microing a scout while two other workstreams sit blocked waiting for a permission prompt or a quick answer.

_Age of Empires_ has an "idle villager" hotkey for a reason. In my current setup, [my Herdr sidebar](/posts/agent-orchestration-with-herdr/) plays the same role. Sorting agents by state turns it into an attention queue that shows who's blocked, who's idle, and who's ready for review. I spend my clicks where they unblock the most work, and I only drop into micro (editing code directly or steering a tricky diff) when a task actually needs my hands on the keyboard.

RTS games also build the habit of **scouting**. Before you commit resources to an expensive build order, you send a scout into the fog of war to see what you're actually dealing with. With coding agents, I get the same payoff from running a cheap research pass first: read the codebase, check constraints, and verify assumptions before letting an agent burn a full context window building the wrong thing.

## Civilization: picking a victory condition

Slowing things down from real-time to turn-based in _Civilization_ highlights a different problem: focus and compounding choices.

When I play _Civ_, I commit to a specific victory condition early so I don't fall behind the other civs trying to do a little bit of everything. Early choices carry weight for the next 150 turns: where you settle your first cities, how you move through the tech tree, and whether you build foundational infrastructure before expanding. You can bounce back from a sloppy mid-game turn, but a messy foundation drags on everything that comes after it.

In agentic development, that early foundation is the repository itself: clear conventions, an accurate `AGENTS.md`, working local scripts, and fast CI checks. Taking an hour to clean up a flaky test suite or document how a project fits together pays off across every agent session that follows.

The "one more turn" trap is very real here too. Because kicking off another agent takes almost no effort, it's easy to keep spawning side quests (one more refactor, one more minor cleanup) instead of finishing what I actually sat down to ship. _Civ_ is a good reminder to stay focused on the victory condition instead of building wonders I don't need.

## Total War: campaign goals, overextending, and auto-resolve

In grand strategy games, especially _Total War_, I've had more than a few campaigns where I eventually had to concede and start over because too many bad decisions piled up. Usually that happens because I tried to fight on multiple fronts or expand in too many directions at once, instead of setting clear strategic goals like capturing a key port or securing the resources required for more advanced units.

_Total War_ makes that tension obvious because it splits the game into two layers: the turn-based campaign map and the real-time tactical battlefield. On the campaign map, you decide which fronts are worth opening and how to keep supply lines intact. On the battlefield, you zoom in and command individual units. Crucially, you don't fight every battle manually. You auto-resolve routine skirmishes where the odds are heavily in your favor, and you take direct command when the terrain is awkward or the AI is likely to throw away your best units.

Running agents across real projects feels very similar:

- **The campaign layer** is picking a small number of real goals, breaking work into isolated tasks, and keeping parallel work separated across repos or Git worktrees so agents don't collide on the same files or leave me with five half-finished branches I end up abandoning.
- **The tactical layer** is stepping directly into a diff, tracing a subtle bug, or writing sensitive logic myself.

Knowing what to auto-resolve (boilerplate, repetitive migrations, well-scoped changes backed by solid tests) and which battles to fight manually (core architecture, tricky edge cases, ambiguous design calls) has turned out to be one of the most useful habits in my day-to-day workflow.

## Stellaris: delegation and keeping automation on rails

_Stellaris_ starts small, with one homeworld and a single science ship, and eventually scales to dozens of planets, fleets, and crises at once. Like _Civ_, you still have to commit to a clear direction or you'll fall behind rival empires. By the mid-game, micromanaging every planet and job slot stops being realistic, so you have to rely on policies, sector automation, and specialized roles.

Anyone who's played _Stellaris_ also knows the catch: leave planet automation vague and the AI will happily build nonsense you have to untangle later. Give a planet a clear designation and tight constraints, and it runs smoothly.

Delegating to coding agents and subagents works the same way. Handing an agent a broad prompt like "clean up this service" produces the software equivalent of an unconfigured planet full of mismatched districts. Delegation gets much more predictable when I narrow the scope up front: one clear job per agent, explicit boundaries on what it shouldn't touch, and a concrete definition of what "done" looks like before it starts.

## Factorio: rebuilding the line and moving the bottleneck

_Factorio_ is already the closest thing to software engineering in game form. You start by hand-crafting, quickly build machines that build machines, and spend the rest of the game chasing bottlenecks. Once a line is running, the job is rarely to craft faster yourself. It's figuring out why the factory stalled. Is iron ore starved? Is power dipping? Is a belt backed up because downstream consumers can't keep up?

I've had _Factorio_ runs where patching around an early-game tangle stopped working, and I had to halt the factory and rebuild an entire production line just to keep progressing down the tech tree.

With coding agents, typing code isn't the bottleneck anymore: **verification and review** are. If I scale up code generation without scaling up automated checks like linters, type checkers, unit tests, and link checks, I just flood my own review queue with unverified diffs. When that happens, tweaking the prompt usually isn't the fix. I have to pause and rebuild the harness around the agents so deterministic checks catch mistakes before a diff ever reaches me.

Just like in _Factorio_, the factory around the work ends up mattering as much as the work itself.

## Where the analogy breaks

Games have clean rules, bounded mechanics, and a save-scum button. Production software doesn't. If a unit in _StarCraft_ misreads a pathfinding order and walks into enemy fire, I lose a unit. If a campaign collapses, I can concede and start a fresh map. If a coding agent slips a subtle bug into a plausible-looking diff and I wave it through review, I ship it to production, and especially at work, I'm still the one on the hook for it.

Agents give me leverage across more fronts at once, which is great, as long as I don't check out on the architecture and the review.

## Closing thoughts

None of these games taught me how to write better TypeScript or debug a broken Kubernetes node. Still, once I started running multiple coding agents at once, a surprising amount of the muscle memory carried over: not staring at one pane while other sessions sit blocked, staying focused on a real goal instead of chasing side quests, knowing when to auto-resolve versus step in, and investing in the checks around the code instead of just generating more of it.

I'm still figuring out where the right balance is between letting agents run and jumping in myself, but it's been funny realizing how much of the workflow feels like a late-night campaign.
