---
title: 'How to run local LLMs on a MacBook Pro in 2026'
author: aj
date: 2026-12-11
description: 'Running Qwen4 and Inkling 2 Mini locally on a 48 GB M5 Pro MacBook Pro with llama.cpp and MLX, then wiring them up to OpenCode and Pi.'
image: /images/how-to-run-local-llms-on-a-macbook-pro/hero.jpg
categories:
  - AI
  - macOS
  - Software Development
tags:
  - ai
  - llm
  - llama.cpp
  - mlx
  - qwen
  - opencode
  - pi
  - macOS
  - developer tools
---

In a [recent post][1], I got OpenCode running with a 256K context window on the RTX 5090 in my Linux workstation. Next, I wanted a local setup on my laptop: an M5 Pro MacBook Pro with 48 GB of unified memory. The goal was to run terminal coding agents like [OpenCode][3] and [Pi][2] offline without sending prompts or source code off the machine.

Apple Silicon works well for this because the CPU and GPU share one memory pool. A discrete PC GPU with 48 GB of VRAM costs thousands of dollars; on a MacBook Pro, the GPU pulls from the same 48 GB of system RAM, which lets a laptop load models that would normally need a workstation card.

Unlike my Linux setup, I skipped [Ollama][7] and LM Studio here and went straight to [`llama.cpp`][8] and [MLX][13]. New architectures usually land in `llama.cpp` first, running the servers directly gives me explicit control over flags like Engram offloading and speculative decoding, and MLX lets me take advantage of Apple's native framework whenever a model supports it. Ollama does not provide any value over plain llama.cpp for me, open-weight models can be downloaded from Hugging Face before they show up on the Ollama catalog.

## A few terms before we start

If you haven't run local models before, four terms come up throughout this post:

- **Inference engine (`llama.cpp` and MLX):** Server software that loads model weights and exposes an HTTP API on `localhost` for chat clients and coding agents. `llama.cpp` runs cross-platform and usually supports new model architectures first; MLX is Apple's framework built specifically for Apple Silicon.
- **Quantization (Q4 / 4-bit):** Compressing model weights down to roughly 4 bits per number so larger models fit in laptop memory with a small quality tradeoff.
- **Context window:** How much conversation history, source code, and tool output a model can keep in memory at once. Larger context windows eat significantly more RAM.
- **Tokens per second (`tok/s`):** Generation speed. Above ~30 tok/s is comfortable to read in real time; 70+ tok/s feels snappy.

## Overview of my setup

Here is what I ended up running on the 48 GB M5 Pro:

| Model                              | Engine                     | Port | Speed       | Agent context |
| :--------------------------------- | :------------------------- | :--- | :---------- | :------------ |
| Qwen4-35B-A3B (Q4)                 | `llama-server` (llama.cpp) | 8080 | 56–80 tok/s | 131,072       |
| Inkling 2 Mini (4-bit)             | `mlx_vlm.server` (MLX)     | 8081 | ~37 tok/s   | 65,536        |
| Qwen3-Coder-30B-A3B (MLX baseline) | `mlx_lm.server` (MLX)      | 8082 | ~88 tok/s   | —             |

Memory is the hard limit. Even with 48 GB of unified RAM, macOS and open apps need their share. With a 128K context window, Qwen4 uses around 33 GB, and Inkling climbs from 17 GB to nearly 40 GB as its context fills up, so I only run one model at a time. Giving each server its own port means my agent configs stay fixed when I switch between them.

A few practical sizing notes before you start:

- **You only need one model to begin:** Qwen3-Coder is an optional text-only MLX baseline; you don't need to download all three. Qwen4 alone takes ~34 GB of disk space, and all three total ~68 GB under `~/.cache/huggingface/hub` (use [`hf cache`][14] later to reclaim space).
- **If you have less than 48 GB of RAM:** On a 32–36 GB Mac, drop `-c` to `65536` or `32768`; on 16–24 GB, start with a smaller quant or a 7B–14B model instead. Activity Monitor's [Memory Pressure graph and Swap Used counter][15] will tell you immediately if your context window is too big.
- **No macOS memory tweaks required:** I left macOS's default GPU wired-memory limit (`iogpu.wired_limit_mb`) untouched. Keeping Qwen4's Engram table out of wired GPU memory keeps it under the default ceiling.

## Step 1: Install the tools

You need four packages on your `PATH`: `llama.cpp` for GGUF models, the Hugging Face CLI for downloads, and the two MLX servers. On macOS, the simplest setup is [Homebrew][16] for `llama.cpp` and [`pipx`][17] for the Python tools (so each server gets its own isolated environment and doesn't clash on dependencies):

```bash
brew install llama.cpp pipx
pipx ensurepath

pipx install huggingface_hub
pipx install mlx-lm
pipx install mlx-vlm
```

Open a new terminal tab after `pipx ensurepath` if this is your first time installing `pipx`. New models like Qwen4 require recent releases (I tested with `llama.cpp` build 12992+ and `mlx-vlm` 0.8.4+), so run `brew upgrade llama.cpp` and `pipx upgrade-all` if you already have older versions installed. Each package covers one piece of the stack:

- `llama.cpp` provides `llama-server` for GGUF models.
- `huggingface_hub` provides the [`hf` CLI][18] for downloading models from Hugging Face.
- [`mlx-lm`][10] serves text-only models on MLX.
- [`mlx-vlm`][9] serves vision-language models (and some newer architectures) on MLX.

On my own Mac I manage all four through [mise][4] (the same tool manager I use on my [Linux workstations][6]), and [`uv tool install`][19] works equally well if you already use `uv`. The commands in the rest of this post are identical either way. You'll also need [OpenCode v1][20], [Pi][2], or both installed from their docs before wiring them up in Step 4.

## Step 2: Run Qwen4 with `llama.cpp`

I expected to run everything on MLX since it's built for Apple Silicon, but new architectures usually land in `llama.cpp` first. Qwen4 wasn't in a released `mlx-lm` build yet while `llama.cpp` picked up support a few days after launch, so `llama-server` with an [Unsloth GGUF build][11] was the fastest way to get it going. `mlx-vlm` 0.8.3 added Qwen4 a few days later, but I'm sticking with `llama.cpp` because MLX slowed down a lot on long prompts in my testing ([comparison below](#llamacpp-vs-mlx-on-the-macbook)).

Qwen4-35B-A3B has 35 billion total parameters, but it's a Mixture of Experts model with only 3 billion active parameters per token, which keeps generation quick on a laptop. It also ships a 20B "Engram" lookup table in a separate 11.5 GB file that `llama.cpp` can page in from the SSD on demand rather than loading into GPU memory upfront, plus a built-in multi-token prediction (MTP) head that drafts multiple tokens at once for extra throughput.

Download the [`UD-Q4_K_XL` quant][21] with `hf`. All the repos in this post are public, so you don't need a Hugging Face account or token. The Qwen4 repo holds several quants, so `--include` pulls just that folder:

```bash
hf download unsloth/Qwen4-35B-A3B-GGUF --include "UD-Q4_K_XL/*"
```

That downloads two files totaling about 34 GB:

- `Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf` (~23 GB) holds the main model weights.
- `Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf` (~11.5 GB) holds the Engram table.

Point `llama-server` at the first file and it finds the second one automatically. `hf download` stores files under `~/.cache/huggingface/hub`, so `find` grabs the first shard cleanly without typing the snapshot hash (and won't trip on `zsh` globbing if you end up with multiple snapshots):

```bash
MODEL=$(find ~/.cache/huggingface/hub/models--unsloth--Qwen4-35B-A3B-GGUF/snapshots -name '*-00001-of-00002.gguf' | head -n 1)

llama-server --model "$MODEL" \
  --alias qwen4-35b-a3b \
  --load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU \
  --spec-type draft-mtp --spec-draft-n-max 2 \
  -c 131072 -np 1 -ngl 99 -fa on --jinja \
  --temp 1.0 --top-p 0.95 --top-k 20 --min-p 0.0 \
  --host 127.0.0.1 --port 8080
```

What the flags do:

- `--alias qwen4-35b-a3b` sets the model name coding agents request over the API.
- `--load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU` keeps the Engram table out of the GPU's wired memory pool and pages it in lazily from disk via `mmap`.
- `--spec-type draft-mtp --spec-draft-n-max 2` turns on multi-token speculative decoding.
- `-c 131072 -np 1` sets a 128K context window dedicated to a single request slot (so the context isn't split across parallel slots), `-ngl 99` offloads the model layers to the GPU, `-fa on` enables flash attention, and `--jinja` uses the model's chat and tool-calling template.
- `--temp`, `--top-p`, `--top-k`, and `--min-p` are the recommended sampling settings for Qwen4.
- `--port 8080` is worth passing explicitly because newer `llama-server` releases default to `9931` instead of `8080`.
- `--host 127.0.0.1` binds to localhost instead of exposing the server on the network.

`llama-server` stays running in the foreground: leave that tab open and work from a second terminal, and press <kbd>Ctrl</kbd> + <kbd>C</kbd> to stop it before loading another model. Once the logs say the server is listening, verify it's ready before configuring an agent:

```bash
curl -s http://127.0.0.1:8080/health
# {"status":"ok"}
```

With those flags, Qwen4 generates at 56–80 tok/s depending on prompt length, processes prompts at 840–960 tok/s ([benchmarks below](#how-the-macbook-compares-to-my-desktop-gpus)), and handles tool calls reliably. In a quick smoke test, OpenCode used it to fix two bugs and write nine passing tests in 31 seconds.

## Step 3: Run MLX models (Inkling 2 Mini and text models)

When a model does have MLX support, pick between `mlx_lm.server` for text-only models (where my [Qwen3-Coder-30B-A3B baseline][22] hit ~88 tok/s) and `mlx_vlm.server` for vision-language models.

One gotcha with `mlx_vlm.server`: it binds to all network interfaces (`0.0.0.0`) by default. Always pass `--host 127.0.0.1`, especially if you're on public Wi-Fi. I pass it to `mlx_lm.server` too so every server behaves the same way.

Both servers accept a Hugging Face repo ID for `--model` and will download it on first start if it isn't cached. I download models ahead of time with `hf download` so server startup doesn't sit silently for several minutes. Stop `llama-server` first and only run one of these at a time (they also run in the foreground; `curl -s http://127.0.0.1:8081/v1/models` confirms the server is up):

```bash
# Inkling 2 Mini (vision-language), about 17 GB
hf download lmstudio-community/Inkling-2-Mini-MLX-4bit
mlx_vlm.server --model lmstudio-community/Inkling-2-Mini-MLX-4bit \
  --host 127.0.0.1 --port 8081

# Qwen3-Coder (text-only baseline, optional), about 17 GB
hf download mlx-community/Qwen3-Coder-30B-A3B-Instruct-4bit
mlx_lm.server --model mlx-community/Qwen3-Coder-30B-A3B-Instruct-4bit \
  --host 127.0.0.1 --port 8082
```

Unlike `llama-server`, MLX servers don't have an `--alias` flag. Coding agents have to request the full repo ID, such as `lmstudio-community/Inkling-2-Mini-MLX-4bit`. They also allocate KV cache dynamically as the conversation grows instead of pre-allocating a fixed `-c` pool, which is why there's no context flag on the server command line and why you enforce the context cap in your agent config.

[Inkling 2 Mini][5] (from Thinking Machines) runs its middle layers three times per token, which brings generation down to roughly half of Qwen4's speed (~37 tok/s), though it still feels fine interactively.

Memory growth at long context is what limits Inkling on a 48 GB Mac. On a 68K-token prompt it peaked at 39.9 GB and macOS started swapping to disk, dragging the whole machine down. Capping Inkling at 64K in my coding agents kept it inside RAM.

## Step 4: Connect coding agents

Because `llama-server`, `mlx_lm.server`, and `mlx_vlm.server` all expose OpenAI-compatible HTTP endpoints on `localhost`, you can point [OpenCode][3] and [Pi][2] directly at them.

### OpenCode

OpenCode uses the same provider layout as in my [RTX 5090 post][1]: `@ai-sdk/openai-compatible` with a `baseURL`. Create or merge a provider block in `~/.config/opencode/opencode.json` for each server you want to use. Here's the one for Qwen4:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "llamacpp": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "llama.cpp (local)",
      "options": { "baseURL": "http://127.0.0.1:8080/v1" },
      "models": {
        "qwen4-35b-a3b": {
          "name": "Qwen4 35B-A3B (UD-Q4_K_XL)",
          "tool_call": true,
          "reasoning": true,
          "limit": { "context": 131072, "output": 16384 }
        }
      }
    }
  }
}
```

The model key has to match what the server expects: the `--alias` for `llama-server`, or the repo ID for MLX. Set `limit.context` to match the server's `-c` value (or your target cap for MLX) so OpenCode compacts conversations before hitting the limit. Once it's saved, pick `llamacpp/qwen4-35b-a3b` inside OpenCode with `/models`, pass `-m llamacpp/qwen4-35b-a3b`, or add a top-level `"model": "llamacpp/qwen4-35b-a3b"` to make it the default. For Inkling, I added a second provider pointing at `http://127.0.0.1:8081/v1` with the repo ID as the model key and a context limit of `65536`.

### Pi

Pi ships with a built-in `llama.cpp` provider, but it expects `llama.cpp`'s router mode on port `9931` rather than a single model on `8080`, so I defined a [custom provider][23] in `~/.pi/agent/models.json`.

There's one quirk with Qwen4: its `reasoning_effort` parameter only accepts `xhigh`, `high`, `low`, and `off`, and rejects anything else. Pi has six thinking levels, so `thinkingLevelMap` translates each one into a value Qwen4 accepts:

```json
{
  "providers": {
    "local-llama": {
      "name": "llama.cpp (local)",
      "baseUrl": "http://127.0.0.1:8080/v1",
      "api": "openai-completions",
      "apiKey": "none",
      "compat": {
        "thinkingFormat": "openai",
        "supportsReasoningEffort": true,
        "supportsDeveloperRole": false,
        "maxTokensField": "max_tokens"
      },
      "models": [
        {
          "id": "qwen4-35b-a3b",
          "name": "Qwen4 35B-A3B (local)",
          "reasoning": true,
          "thinkingLevelMap": {
            "off": "off",
            "minimal": "low",
            "low": "low",
            "medium": "high",
            "high": "high",
            "xhigh": "xhigh"
          },
          "contextWindow": 131072,
          "maxTokens": 32768
        }
      ]
    }
  }
}
```

Mapping `"off": "off"` explicitly forces Pi to send `"off"` instead of omitting `reasoning_effort`, which matters because Qwen4 defaults to `high` when that parameter is missing. To add an MLX server like Inkling, add another provider pointing at `http://127.0.0.1:8081/v1` using the same `api`, `apiKey`, and `compat` settings, set `id` to the full Hugging Face repo ID with `contextWindow: 65536`, and omit `thinkingLevelMap` (that mapping is Qwen4-specific).

Start Pi against the local server with `pi --model local-llama/qwen4-35b-a3b`. With that config and `--thinking low`, Pi finished the same two-bug fix and nine-test task in 8 seconds, down from OpenCode's 31 seconds. That gap comes down to thinking effort: OpenCode ran at its default (`high` on Qwen4), so the model wrote far more reasoning before each tool call. You can dial that down in OpenCode too (with `"options": { "reasoningEffort": "low" }` on the model entry or via `/variants`). Both were single runs, so take the timings as rough, but for routine edits `low` is plenty and much quicker.

## Putting the local model to a real test

Starting these servers by hand got old fast. Each one has its own flags and port, and I had to remember to stop one model before loading another. Instead of writing a helper script myself, I pointed Pi at local Qwen4 and asked it to build a personal interactive bash launcher (using [`fzf`][24]) for my [dotfiles][25]. It's not a standalone release, just a practical way to see if a local model could ship something real. I wanted it to start and stop servers, show status, tail logs, discover cached models, and warn me before loading a second large model.

On the first pass, Qwen4 produced a working 530-line script, ran [`shellcheck`][26] against it, and tested the non-interactive paths. That went better than I expected from a 3B-active-parameter model running on a laptop.

Choosing "start a server" in the `fzf` menu lists the models it found in the Hugging Face cache, with the Qwen4 preset at the top:

![The llm-launcher start menu in a terminal, listing three models found in the Hugging Face cache: 01 qwen4-35b-a3b (Qwen4 preset, llama-server :8080), 02 lmstudio-community/Inkling-2-Mini-MLX-4bit (mlx_vlm.server :8081) and 03 mlx-community/Qwen3-Coder-30B-A3B-Instruct-4bit (mlx_lm.server :8082).](/images/how-to-run-local-llms-on-a-macbook-pro/launcher-start-picker.png)

Once a server is up, the status view shows each engine's port, PID, model, and health response:

![The llm-launcher status screen: llama-server on port 8080 with PID 55834, model Qwen4-35B-A3B-UD-Q4_K_XL, alias qwen4-35b-a3b and health {"status":"ok"}; mlx_vlm.server on 8081 and mlx_lm.server on 8082 are stopped.](/images/how-to-run-local-llms-on-a-macbook-pro/launcher-status.png)

Next, I had [Claude Code][27] review the script and exercise the interactive menus. It found seven bugs, mostly classic shell-scripting traps:

- Starting servers with `nohup cmd &` left them in the launcher's process group, so hitting <kbd>Ctrl</kbd> + <kbd>C</kbd> in the menu killed the running model server too.
- The readiness check reported "Ready" as soon as the port answered, including HTTP `503` responses while `llama-server` was still loading weights.
- Declining the warning to stop an already-running model still went ahead and launched the second one.
- A few smaller bugs in model discovery, default context limits for other GGUF files, and <kbd>Ctrl</kbd> + <kbd>C</kbd> handling while tailing logs.

I sent all seven items back to Pi in one prompt with reproduction steps and checks, and Qwen4 fixed all of them in a single pass.

## How the MacBook compares to my desktop GPUs

To get a fair comparison against the Nvidia cards in my homelab, I benchmarked the same Qwen4 quant (`UD-Q4_K_XL`) the same way across four machines:

- A short Python script sending one cold chat request per prompt length (523 to ~114K tokens), sliced from the same text file so every host sees identical input.
- Thinking enabled, 256 generated tokens per request, prompt caching off.
- The `llama-server` command from Step 2, recording the server's own prompt-processing (prefill) and generation (decode) timings.
- The MacBook plugged in with nothing else heavy running.

The Nvidia hosts ran the same flags. The only per-host tweak was `--n-cpu-moe` to keep enough experts in system RAM on the 24 GB cards, where the model plus a 128K context won't fit entirely in VRAM:

| Machine             | Model placement             | Prefill (tok/s) | Decode (tok/s) | Cold 114K-token prompt |
| :------------------ | :-------------------------- | --------------: | -------------: | ---------------------: |
| RTX 5090 (32 GB)    | all on the GPU              |     8,159–8,968 |        209–282 |                   15 s |
| RTX 4090 (24 GB)    | experts of 10 layers in RAM |     1,518–1,556 |        110–125 |                   77 s |
| RTX 3090 (24 GB)    | experts of 9 layers in RAM  |     1,059–1,076 |         94–101 |                  110 s |
| MacBook Pro, M5 Pro | all in 48 GB unified memory |         839–956 |          56–80 |                  140 s |

<div class="chart-group">
<figure class="chart">
<figcaption class="chart-title">Reading the prompt (prefill)<span class="chart-sub">tokens per second at a 114K-token prompt, higher is better</span></figcaption>
<ul class="chart-rows">
<li class="chart-row" title="RTX 5090 (all on the GPU): 8,159 tok/s"><span class="chart-label">RTX 5090</span><span class="chart-track"><span class="chart-bar" style="--f: 1.000" aria-hidden="true"></span><span class="chart-value">8,159</span></span></li>
<li class="chart-row" title="RTX 4090 (experts of 10 layers in system RAM): 1,532 tok/s"><span class="chart-label">RTX 4090</span><span class="chart-track"><span class="chart-bar" style="--f: 0.188" aria-hidden="true"></span><span class="chart-value">1,532</span></span></li>
<li class="chart-row" title="RTX 3090 (experts of 9 layers in system RAM): 1,059 tok/s"><span class="chart-label">RTX 3090</span><span class="chart-track"><span class="chart-bar" style="--f: 0.130" aria-hidden="true"></span><span class="chart-value">1,059</span></span></li>
<li class="chart-row is-focus" title="MacBook M5 Pro (all in 48 GB unified memory): 839 tok/s"><span class="chart-label">MacBook M5 Pro</span><span class="chart-track"><span class="chart-bar" style="--f: 0.103" aria-hidden="true"></span><span class="chart-value">839</span></span></li>
</ul>
</figure>
<figure class="chart">
<figcaption class="chart-title">Writing the answer (decode)<span class="chart-sub">tokens per second at a 114K-token prompt, with MTP, higher is better</span></figcaption>
<ul class="chart-rows">
<li class="chart-row" title="RTX 5090 (all on the GPU): 242 tok/s"><span class="chart-label">RTX 5090</span><span class="chart-track"><span class="chart-bar" style="--f: 1.000" aria-hidden="true"></span><span class="chart-value">242</span></span></li>
<li class="chart-row" title="RTX 4090 (experts of 10 layers in system RAM): 119 tok/s"><span class="chart-label">RTX 4090</span><span class="chart-track"><span class="chart-bar" style="--f: 0.490" aria-hidden="true"></span><span class="chart-value">119</span></span></li>
<li class="chart-row" title="RTX 3090 (experts of 9 layers in system RAM): 99 tok/s"><span class="chart-label">RTX 3090</span><span class="chart-track"><span class="chart-bar" style="--f: 0.407" aria-hidden="true"></span><span class="chart-value">99</span></span></li>
<li class="chart-row is-focus" title="MacBook M5 Pro (all in 48 GB unified memory): 63 tok/s"><span class="chart-label">MacBook M5 Pro</span><span class="chart-track"><span class="chart-bar" style="--f: 0.261" aria-hidden="true"></span><span class="chart-value">63</span></span></li>
</ul>
</figure>
</div>

Here is the MacBook's breakdown across prompt lengths:

| Prompt (tokens) | Prefill (tok/s) | Decode (tok/s) | MTP drafts accepted | Total time |
| --------------: | --------------: | -------------: | ------------------: | ---------: |
|             523 |             887 |           80.0 |                 72% |      3.8 s |
|           8,322 |             956 |           63.3 |                 48% |     12.8 s |
|          32,463 |             916 |           61.7 |                 49% |     39.6 s |
|          64,568 |             888 |           56.4 |                 44% |     77.3 s |
|         113,994 |             839 |           63.2 |                 62% |    140.0 s |

What the numbers show:

- **Compared to the RTX 3090:** The MacBook decodes at about two-thirds the 3090's speed and prefills 10–20% slower. Having 48 GB of unified memory narrows the gap: the 3090 has to spill 9 layers' experts into system RAM to reach a 128K context, whereas the MacBook keeps everything in one pool.
- **Cold prefill:** A cold 114K-token prompt took 140 seconds on the MacBook versus 15 seconds on the RTX 5090. In normal agent sessions `llama-server` reuses the cached prompt prefix across turns, so you mostly pay that wait once, though loading a big codebase from scratch still takes a couple of minutes.
- **Context scaling:** Prefill dropped only ~12% between 8K and 114K tokens. Decode varied more with MTP draft acceptance than with context length: the 114K run decoded faster than the 64K run because 62% of drafts were accepted instead of 44%.
- **MTP speedup:** With MTP turned off, the same benchmark decoded at 48–55 tok/s, so speculative decoding added 11–47% depending on the prompt.
- **Memory headroom:** During the 114K-token request, free memory dipped from 29% to 26% with zero swapping.

A couple of caveats: each prompt length only ran once, and draft acceptance fluctuates enough that decode can swing ±15% between runs. The MacBook was also on an older `llama.cpp` build (12992 versus 13053 on the Linux hosts).

### llama.cpp vs MLX on the MacBook

Once `mlx-vlm` supported Qwen4, I ran the same benchmark against `mlx_vlm.server` (0.8.4) with the [LM Studio 4-bit MLX build][12]. That build can't use the MTP head yet, so I also reran `llama.cpp` with MTP turned off for a fair comparison:

| Prompt (tokens) | Prefill, llama.cpp (no MTP) | Prefill, MLX | Decode, llama.cpp (MTP) | Decode, llama.cpp (no MTP) | Decode, MLX |
| --------------: | --------------------------: | -----------: | ----------------------: | -------------------------: | ----------: |
|             523 |                         865 |        1,192 |                    80.0 |                       54.4 |        67.8 |
|           8,322 |                         989 |        1,297 |                    63.3 |                       54.7 |        58.8 |
|          32,463 |                       1,003 |        1,271 |                    61.7 |                       53.9 |        45.9 |
|          64,568 |                         973 |        1,199 |                    56.4 |                       50.6 |        35.7 |
|         113,994 |                         936 |        1,049 |                    63.2 |                       47.8 |        24.7 |

MLX reads prompts 12–38% faster (the cold 114K prompt finished in 119 seconds versus 127 without MTP), but its decode speed falls off as the context grows, down to 25 tok/s at 114K, and it used about 39 GB of memory versus ~30 GB for `llama.cpp` (with MTP off). It did pass the Pi coding task, but took 197 seconds in a single run versus 77 seconds on average for `llama.cpp`, and only after I launched `mlx_vlm.server` with the `APC_MEMORY_RESERVE_GB=1` environment variable to lower the automatic prefix cache's memory reserve, because the default rejected a 34K-token turn.

### A real coding task on every machine

Speed numbers don't tell you whether the model can actually finish a job, so I also gave Pi the same coding task on every machine: fix five bugs in a small Python project using a 130 KB spec as the reference, then add regression tests. Hidden tests the model never saw graded each run. With the 128K setup from above, every run passed on every machine. The average time to finish was 10 seconds on the RTX 5090, 35 seconds on the 4090, 50 seconds on the 3090, and 77 seconds on the MacBook. The laptop is the slowest, but a working fix in just over a minute is fine for the kind of work I'd hand a local model.

<div class="chart-group">
<figure class="chart">
<figcaption class="chart-title">Cold 114K-token prompt<span class="chart-sub">seconds until the answer is done, lower is better</span></figcaption>
<ul class="chart-rows">
<li class="chart-row" title="RTX 5090 (all on the GPU): 15 s"><span class="chart-label">RTX 5090</span><span class="chart-track"><span class="chart-bar" style="--f: 0.108" aria-hidden="true"></span><span class="chart-value">15</span></span></li>
<li class="chart-row" title="RTX 4090 (experts of 10 layers in system RAM): 77 s"><span class="chart-label">RTX 4090</span><span class="chart-track"><span class="chart-bar" style="--f: 0.550" aria-hidden="true"></span><span class="chart-value">77</span></span></li>
<li class="chart-row" title="RTX 3090 (experts of 9 layers in system RAM): 110 s"><span class="chart-label">RTX 3090</span><span class="chart-track"><span class="chart-bar" style="--f: 0.786" aria-hidden="true"></span><span class="chart-value">110</span></span></li>
<li class="chart-row is-focus" title="MacBook M5 Pro (all in 48 GB unified memory): 140 s"><span class="chart-label">MacBook M5 Pro</span><span class="chart-track"><span class="chart-bar" style="--f: 1.000" aria-hidden="true"></span><span class="chart-value">140</span></span></li>
</ul>
</figure>
<figure class="chart">
<figcaption class="chart-title">Pi coding task<span class="chart-sub">average seconds per run with a 128K window, lower is better</span></figcaption>
<ul class="chart-rows">
<li class="chart-row" title="RTX 5090 (all on the GPU): 10 s, 2 runs"><span class="chart-label">RTX 5090</span><span class="chart-track"><span class="chart-bar" style="--f: 0.130" aria-hidden="true"></span><span class="chart-value">10</span></span></li>
<li class="chart-row" title="RTX 4090 (experts of 10 layers in system RAM): 35 s, 3 runs"><span class="chart-label">RTX 4090</span><span class="chart-track"><span class="chart-bar" style="--f: 0.455" aria-hidden="true"></span><span class="chart-value">35</span></span></li>
<li class="chart-row" title="RTX 3090 (experts of 9 layers in system RAM): 50 s, 3 runs"><span class="chart-label">RTX 3090</span><span class="chart-track"><span class="chart-bar" style="--f: 0.649" aria-hidden="true"></span><span class="chart-value">50</span></span></li>
<li class="chart-row is-focus" title="MacBook M5 Pro (all in 48 GB unified memory): 77 s, 3 runs"><span class="chart-label">MacBook M5 Pro</span><span class="chart-track"><span class="chart-bar" style="--f: 1.000" aria-hidden="true"></span><span class="chart-value">77</span></span></li>
</ul>
</figure>
</div>

The test also showed how much context a coding agent really needs. Reading the spec alone took about 35K tokens, so when I told Pi it only had a 32K window, most runs failed, even on the RTX 5090. From 49K up, all 34 runs across the four machines passed, because Pi compacts (summarizes) the older conversation once it gets close to the limit. That's why I give Pi the full 128K window on the MacBook: it has the memory for it, and the agent rarely has to stop and compact in the middle of a task.

<figure class="chart chart--neutral">
<figcaption class="chart-title">Pi task runs that passed, by context window<span class="chart-sub">context window Pi was told (tokens), runs passed across all four machines</span></figcaption>
<ul class="chart-rows">
<li class="chart-row" title="32,768-token window: 1 of 6 runs passed (17%)"><span class="chart-label">32,768</span><span class="chart-track"><span class="chart-bar" style="--f: 0.167" aria-hidden="true"></span><span class="chart-value">1 of 6</span></span></li>
<li class="chart-row" title="49,152-token window: 9 of 9 runs passed (100%)"><span class="chart-label">49,152</span><span class="chart-track"><span class="chart-bar" style="--f: 1.000" aria-hidden="true"></span><span class="chart-value">9 of 9</span></span></li>
<li class="chart-row" title="57,344-token window: 3 of 3 runs passed (100%)"><span class="chart-label">57,344</span><span class="chart-track"><span class="chart-bar" style="--f: 1.000" aria-hidden="true"></span><span class="chart-value">3 of 3</span></span></li>
<li class="chart-row" title="65,536-token window: 5 of 5 runs passed (100%)"><span class="chart-label">65,536</span><span class="chart-track"><span class="chart-bar" style="--f: 1.000" aria-hidden="true"></span><span class="chart-value">5 of 5</span></span></li>
<li class="chart-row" title="81,920-token window: 3 of 3 runs passed (100%)"><span class="chart-label">81,920</span><span class="chart-track"><span class="chart-bar" style="--f: 1.000" aria-hidden="true"></span><span class="chart-value">3 of 3</span></span></li>
<li class="chart-row" title="131,072-token window: 14 of 14 runs passed (100%)"><span class="chart-label">131,072</span><span class="chart-track"><span class="chart-bar" style="--f: 1.000" aria-hidden="true"></span><span class="chart-value">14 of 14</span></span></li>
</ul>
<p class="chart-note">Reading the spec alone takes about 35K tokens, so a 32K window can&#x27;t hold it.</p>
</figure>

## Closing thoughts

On a 48 GB M5 Pro MacBook Pro, local models are finally usable for real multi-step coding agent tasks offline. Even at 48 GB, memory is tight once you leave room for a browser and an editor (one large model at a time is the practical limit), and keeping both `llama.cpp` and MLX installed avoids waiting for MLX support every time a new model comes out.

Even after watching Qwen4 write and fix a 530-line script locally, I'm not replacing frontier cloud models for day-to-day work. It still needed a stronger reviewer to catch the subtle process-group and readiness bugs, and my time is worth more than wrestling with a weaker model when I have an internet connection.

This setup is most useful when cloud models aren't an option: no internet access, creating quick scripts without burning frontier model tokens, or keeping sensitive files on the laptop. Running a fast local model for a first pass and reviewing the output myself (or with a frontier model later) is good enough now that I'll keep it installed.

I ended up using this setup more than I expected and not just for coding. My internet was out for over 24 hours recently and while I had internet through mobile hotspot I still ended up seeing how far I could get with Qwen4 and no internet at all. I talked through how to approach creating a custom IoT device including the hardware and software required. I also asked the local model about the climate of my town and it pretty much had the Wikipedia page memorized and could answer some more detailed questions with reasonable accuracy.

These days I never know when the government may "rug pull" AI models so I am happy to have local models downloaded and configured before things get worse.

## Related posts

- [OpenCode and Ollama but with 256K context on an RTX 5090][1]
- [A Linux development environment with mise][6]
- [Running LLMs on your hardware][7]

## Sources

- [Pi quickstart][2]
- [OpenCode v1 custom provider docs][3]
- [mise][4]
- [llama.cpp server documentation][8]
- [mlx-lm][10]
- [mlx-vlm][9]
- [Unsloth: Qwen4-35B-A3B GGUF][11]
- [LM Studio: Qwen4-35B-A3B MLX 4-bit][12]

[1]: /posts/opencode-ollama-256k-context/
[2]: https://docs.pi.dev/latest/quickstart
[3]: https://opencode.ai/v1/docs/providers/#custom-provider
[4]: https://mise.jdx.dev/
[5]: https://huggingface.co/lmstudio-community/Inkling-2-Mini-MLX-4bit
[6]: /posts/linux-development-environment-with-mise/
[7]: /posts/ollama-blog/
[8]: https://github.com/ggml-org/llama.cpp/tree/master/tools/server
[9]: https://github.com/Neywa-Labs/mlx-vlm
[10]: https://github.com/ml-explore/mlx-lm
[11]: https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF
[12]: https://huggingface.co/lmstudio-community/Qwen4-35B-A3B-MLX-4bit
[13]: https://github.com/ml-explore/mlx
[14]: https://huggingface.co/docs/huggingface_hub/guides/cli#hf-cache
[15]: https://support.apple.com/en-euro/guide/activity-monitor/-actmntr1004/mac
[16]: https://brew.sh/
[17]: /posts/macos-setup-2026/#pipx
[18]: https://huggingface.co/docs/huggingface_hub/guides/cli
[19]: https://docs.astral.sh/uv/guides/tools/#installing-tools
[20]: https://opencode.ai/v1/docs/#install
[21]: https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/main/UD-Q4_K_XL
[22]: https://huggingface.co/mlx-community/Qwen3-Coder-30B-A3B-Instruct-4bit
[23]: https://docs.pi.dev/latest/models-configuration
[24]: /posts/modern-cli-2026/#fzf
[25]: /posts/dotfiles-private-repo/
[26]: https://www.shellcheck.net/
[27]: /posts/terminal-ai-coding-tools/#claude-code
