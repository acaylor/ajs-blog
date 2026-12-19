---
title: 'Replacing Ollama with llama-server across two GPU hosts'
author: aj
date: 2026-12-18
image: /images/replacing-ollama-with-llama-server/hero.jpg
description: 'Moving off Ollama to llama-server under systemd on two Linux GPU hosts, sizing Qwen4-35B-A3B for 24 GB GPUs, locking down port 8080 with nftables, and wiring up Hermes Agent, Open WebUI, and Grafana alerts.'
categories:
  - Homelab
  - AI
  - Kubernetes
tags:
  - llama.cpp
  - llm
  - qwen
  - ollama
  - hermes-agent
  - open-webui
  - nvidia
  - ansible
  - grafana
  - prometheus
  - kubernetes
  - k3s
  - homelab
---

Until recently, [Hermes Agent](/posts/hermes-agent-on-kubernetes/) and Open WebUI both shared a single Ollama instance on my RTX 4090 (`ayymd`) inside [k3s](/posts/k3s-homelab/). I covered that setup in [A private AI stack on Kubernetes](/posts/private-ai-k8s-stack/) and [Running Qwen3.8 on Kubernetes with an RTX 4090](/posts/qwen-ollama-kubernetes-rtx-4090/). Once I brought a second 24 GB GPU host online (`sigma`, with an RTX 3090), I moved off Ollama completely and replaced it with [`llama-server`](https://github.com/ggml-org/llama.cpp) running directly on each Linux host under systemd.

That RTX 3090 had actually been sitting in a box for three years. I bought it back in 2021 and planned to sell it after I got the 4090, but I was afraid of getting scammed and kept putting it off. Now in 2026, it gets a second life hosting LLMs.

If you're new to local LLMs and terms like quantization, context windows, KV cache, or `tok/s`, start with [How to run local LLMs on a MacBook Pro in 2026](/posts/how-to-run-local-llms-on-a-macbook-pro/#a-few-terms-before-we-start) or [Running LLMs on your hardware](/posts/ollama-blog/). Here I'll walk through how I set up `llama-server` on Linux GPU hosts, using my two-GPU homelab setup to show the exact flags, firewall rules, and monitoring I landed on.

## Why `llama-server` instead of Ollama or vLLM

My original plan was to run vLLM on the RTX 4090 for agent traffic and `llama-server` on the RTX 3090 for chat. Once I started testing, sticking with `llama-server` everywhere turned out to be much simpler. The usual knock against `llama.cpp` (the project behind `llama-server`) is fiddling with flags, and frontier models like Anthropic's Opus 5.5 make installing and tuning it trivial now. I also have no interest in a GUI app; I want my inference engine running on headless Linux servers.

I already run `llama-server` on my [MacBook Pro](/posts/how-to-run-local-llms-on-a-macbook-pro/) and my RTX 5090 workstation, so keeping the same binary, GGUF files, and CLI flags on my Linux servers means less to maintain. New open-weight models like Qwen4-35B-A3B also tend to land in `llama.cpp` first, and running `llama-server` directly gives me full control over memory layout, KV cache quantization, and speculative decoding (multi-token prediction, or MTP) without working around Ollama's wrapper.

I also wanted to get away from Ollama's defaults and the container headaches I ran into on k3s. Ollama quietly offloads layers to the CPU when a context window is slightly too large, which makes performance fall off a cliff without an obvious error. `llama-server` just fails to start or OOMs loudly so I know to tune it. Running it directly under systemd also sidesteps the Ubuntu 26.04 containerd AppArmor signal bug I hit in my [Qwen3.8 on Kubernetes post](/posts/qwen-ollama-kubernetes-rtx-4090/#the-ghost-in-the-gpu).

A single 24 GB card can serve a long 128K agent context or a few fast chat sessions, just not both at the same time. When Hermes was reading a large file on `ayymd`, a simple Open WebUI chat message would sit behind that prefill for 9 to 18 seconds. Splitting the work across two hosts fixed that:

| Host    | GPU      | Role            | `llama-server` sizing                                                        |
| :------ | :------- | :-------------- | :--------------------------------------------------------------------------- |
| `ayymd` | RTX 4090 | Hermes Agent    | 128K context, 1 slot, 8 MoE layers on CPU, `q8_0` KV, MTP speculative decode |
| `sigma` | RTX 3090 | Open WebUI chat | 48K context across 3 slots (16K each), full model in VRAM, `q8_0` KV, no MTP |

![Architecture diagram of the two-host llama-server setup: Hermes Agent and Open WebUI in k3s call port 8080 through nftables and Bearer authentication on ayymd (RTX 4090, 128K single slot) and sigma (RTX 3090, 48K across 3 slots), while local Grafana Alloy agents on each host ship metrics to Prometheus on a Mac mini for Grafana alert evaluation in k3s.](/images/replacing-ollama-with-llama-server/architecture-overview.svg)

## Step 1: Install `llama-server` and run a quick test

I always start by running `llama-server` interactively on `127.0.0.1` before writing any systemd unit or firewall rules. It's much easier to verify the NVIDIA driver, weights, and flags when you can see the startup logs right in your terminal.

Upstream `llama.cpp` publishes prebuilt Ubuntu CUDA binaries alongside a separate CUDA runtime archive, so the host only needs the NVIDIA driver. You don't need a compiler or the full CUDA toolkit. I wrapped the download, SHA-256 verification, and versioned symlink layout into `ubuntu-llama-cpp.sh` in [linux_setup](https://github.com/acaylor/linux_setup) (it works on Fedora too, or you can unpack the release tarballs by hand). To grab the model weights, you'll also need the `hf` CLI from `huggingface_hub` (for example, `uv tool install huggingface_hub` or `pipx install huggingface_hub`):

```bash
# Installs prebuilt CUDA 12.8 binaries into ~/.local/opt/llama.cpp/current
./ubuntu-llama-cpp.sh --backend cuda-12.8

# Download Qwen4-35B-A3B (UD-Q4_K_XL, two shards totaling ~34 GB)
hf download unsloth/Qwen4-35B-A3B-GGUF \
  --include "UD-Q4_K_XL/*" \
  --local-dir ~/models/Qwen4-35B-A3B-GGUF
```

Point `--model` at shard `00001-of-00002.gguf` and `llama-server` loads the second shard (Qwen4's 11.5 GB Engram lookup table) automatically. Here is a quick local test using `sigma`'s 3-slot chat flags, bound to localhost:

```bash
llama-server \
  --model ~/models/Qwen4-35B-A3B-GGUF/UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf \
  --alias qwen4-35b-a3b \
  --load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU \
  -ngl 99 -fa on --jinja \
  -c 49152 -np 3 --n-cpu-moe 0 -ctk q8_0 -ctv q8_0 -ub 128 \
  --host 127.0.0.1 --port 8080
```

A couple of those flags are worth knowing up front. Always pass `--port 8080` explicitly because newer `llama-server` builds default to `9931`. The `--load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU` combination is what makes Qwen4 practical on a 24 GB GPU: it keeps the 11.5 GB Engram table out of VRAM and pages it in lazily from disk instead (drop those three flags if you're running a model without an Engram table). The `-ngl 99 -fa on --jinja` flags offload the remaining layers to the GPU, turn on flash attention, and enable the model's chat and tool-calling template.

In another terminal, check that `/health` returns `200` (`503` means the model is still loading) and send a quick test completion:

```bash
curl -fsS http://127.0.0.1:8080/health

curl -fsS http://127.0.0.1:8080/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "qwen4-35b-a3b",
    "messages": [{"role": "user", "content": "Say hello in five words."}],
    "max_tokens": 64
  }'
```

## Step 2: Size the model and slots to your GPU

Getting the server to load is the easy part. Keeping it from crashing once a real prompt fills the context window comes down to four flags:

- `-c` sets the total context pool, which `llama-server` divides equally across `-np` parallel slots.
- `--n-cpu-moe N` keeps the Mixture-of-Experts (MoE) weights for the first `N` layers in system RAM so the rest of the model fits in VRAM.
- `-ctk q8_0 -ctv q8_0` quantizes the KV cache from 16-bit to 8-bit, cutting cache VRAM roughly in half.
- `-ub` sets the physical micro-batch size. On `sigma`'s 3-slot config, the default `-ub 512` loaded cleanly and then crashed on the first request with a cuBLAS out-of-memory error. Dropping it to `-ub 128` shrank the compute buffer enough to run without issues.

### Check real VRAM headroom, not `total - used`

While sending a long prompt near your context limit, watch `nvidia-smi`:

```bash
nvidia-smi --query-gpu=memory.total,memory.used,memory.free --format=csv -l 1
```

Pay attention to `memory.free` rather than subtracting `memory.used` from `memory.total`. The NVIDIA driver reserves a chunk of VRAM that `nvidia-smi` doesn't include in `memory.used` (450 MiB on an RTX 3090 and 506 MiB on an RTX 4090).

That caught me off guard on `sigma`. My first sizing test looked like ~505 MiB free on the 48K 3-slot config, right at the 500 MiB margin I wanted, when `memory.free` was actually sitting at 56 to 70 MiB. Shrinking the context barely moved the needle because Qwen4's hybrid attention only uses full attention on one in four layers, so `q8_0` KV cache only takes about 60 MiB per 4K tokens:

- `49152` (16K per slot): ~56 MiB actually free
- `32768` (10.9K per slot): ~300 MiB actually free
- `18432` (6K per slot): ~520 MiB actually free

Getting a true 500 MiB margin meant cutting every chat slot down to 6K tokens. Since `llama-server` allocates its peak VRAM on the first request and stays flat after that, I kept `49152` as a trial with a low-VRAM alert at 30 MiB and `32768` ready if it ever causes trouble.

![Memory placement diagram showing how a 34 GB Qwen4-35B-A3B model fits on 24 GB GPUs: the 11.5 GB Engram table stays on disk via lazy mmap, ayymd offloads 8 MoE layers to system RAM while sigma keeps all active layers in VRAM, and a zoomed view of the final 1,500 MiB of 24,564 MiB VRAM highlights the hidden NVIDIA driver reserve (506 MiB on ayymd, 450 MiB on sigma) versus actual memory.free (914 MiB on headless ayymd, ~56 MiB on sigma).](/images/replacing-ollama-with-llama-server/vram-memory-layout.svg)

### How hardware, offload, and slots behaved in benchmarks

Before deciding how to split work between `ayymd` and `sigma`, I benchmarked Qwen4-35B-A3B (`UD-Q4_K_XL`) across four machines at a 128K context (`-c 131072 -np 1` with MTP on, using `llama.cpp` build `13053` on Linux and `12992` on macOS). Prefill speeds were measured across 8K to 114K-token prompts:

| Host               | GPU / Memory                | Config                         | Prefill (tok/s) | Decode (tok/s) | Cold 114K request |
| :----------------- | :-------------------------- | :----------------------------- | --------------: | -------------: | ----------------: |
| `papa`             | RTX 5090 (32 GB, DDR5-6000) | `--n-cpu-moe 0`, 29.3 GB VRAM  |     8,159–8,968 |        209–282 |              15 s |
| `ayymd`            | RTX 4090 (24 GB, DDR5-3600) | `--n-cpu-moe 10`, 24.0 GB VRAM |     1,518–1,556 |        110–125 |              77 s |
| `sigma`            | RTX 3090 (24 GB, DDR4-3200) | `--n-cpu-moe 9`, 23.9 GB VRAM  |     1,059–1,076 |         94–101 |             110 s |
| MacBook Pro M5 Pro | 48 GB unified (Metal)       | All in unified memory          |         839–956 |          56–80 |             140 s |

In this benchmark `ayymd` needed `--n-cpu-moe 10` because it was still running a desktop display manager greeter that held ~380 MiB of VRAM. Once I switched `ayymd` to boot headless in Step 3, I had enough headroom to drop that down to `--n-cpu-moe 8` for production.

![Horizontal bar chart of Qwen4-35B-A3B cold 114K-token request time across four machines: papa (RTX 5090) finishes in 15 seconds, ayymd (RTX 4090) in 77 seconds, sigma (RTX 3090) in 110 seconds, and the M5 Pro MacBook Pro in 140 seconds.](/images/replacing-ollama-with-llama-server/qwen4-cold-114k-request.svg)

Offloading the first few MoE layers to system RAM has the steepest decode penalty. After that, the curve flattens out because Qwen4 only activates 8 of its 256 experts per token:

![Line chart of Qwen4-35B-A3B decode speed versus MoE layers offloaded to system RAM: papa drops from 218 to 62 tok/s, ayymd from 137 (at 2 layers) to 45 tok/s with its production setting marked at 8 layers (108 tok/s), and sigma from 130 to 39 tok/s, compared against a dashed MacBook M5 Pro baseline at 54.4 tok/s.](/images/replacing-ollama-with-llama-server/qwen4-decode-vs-offload.svg)

The part that actually shaped my production config was testing concurrent agents. I ran a fixed coding-agent benchmark (using Pi to fix five seeded bugs against a 130 KB spec) with 1, 2, and 4 clients hitting `ayymd` at once. With 8 layers of MoE experts living in RAM, adding more server slots didn't improve throughput:

- **1 slot (`-c 131072`):** 36 s for 1 client, 67 s each for 2 clients, 173 s each for 4 clients (100% pass rate).
- **2 slots (`-c 131072 -np 2`, 64K each):** 73 s each for 2 clients, 155 s each for 4. Basically the same total throughput, except each agent only got half the context window.
- **4 slots with unified KV (`-np 4 -kvu`):** failed half the runs with `Context size has been exceeded`.

![Grouped horizontal bar chart comparing mean wall time per Pi coding agent for 1, 2, and 4 concurrent clients on a single 128K slot: ayymd takes 36 s, 67 s, and 173 s respectively, while sigma takes 62 s, 138 s, and 260 s.](/images/replacing-ollama-with-llama-server/qwen4-parallel-agents.svg)

On `sigma`, with all weights in VRAM (`--n-cpu-moe 0`, no MTP), parallel chat scaled much better. With three concurrent users, per-user decode only dipped from 121 tok/s (1 user) to 85 tok/s (3 users), with time to first token around 1.2 s on a new chat and 0.35 s on follow-ups.

That's why `ayymd` runs `-np 1` at 128K (with Hermes capped at two parallel subagents) while `sigma` runs `-np 3` at 48K for Open WebUI.

## Step 3: Run `llama-server` as a systemd service

Once I had flags that survived real prompts, I wrapped `llama-server` in a systemd unit so it comes back automatically after reboots or crashes. In my homelab I render this across both hosts with [Ansible](/posts/ansible/), though the setup is simple enough to do by hand on a single Ubuntu box.

First, boot headless so no display manager greeter holds GPU memory (this takes effect on reboot, or you can run `sudo systemctl isolate multi-user.target` right away), then create a dedicated `llama` system user and directories:

```bash
# Recovered ~380 MiB on ayymd (914 MiB free with the model loaded)
sudo systemctl set-default multi-user.target

sudo useradd --system --home-dir /var/lib/llama --create-home --shell /usr/sbin/nologin llama
sudo install -d -m 0750 /etc/llama-server
sudo install -d -m 0750 -o llama -g llama /var/lib/llama/models
```

Because the systemd unit runs as `llama` with `ProtectHome=yes`, the binaries and model files can't live under your personal home directory. Copy (or unpack) the `llama.cpp` binaries into `/opt/llama.cpp/current`, and hard-link your downloaded GGUF shards into `/var/lib/llama/models` so you're not storing two 34 GB copies on disk (both paths need to be on the same filesystem, and the shards must be readable by the `llama` user).

Next, generate a random API key (for example, `openssl rand -hex 32`) and save it in `/etc/llama-server/llama-server.env` (`chmod 600`, owned by `root`):

```bash
# /etc/llama-server/llama-server.env
LLAMA_API_KEY=<generate-a-long-random-token>
```

`llama-server` picks up `LLAMA_API_KEY` from the environment automatically, which keeps the secret out of `ps` output and out of the unit file. With a key set, `/health` stays open for probes while `/v1/*` and `/metrics` require `Authorization: Bearer <key>`.

Here is `/etc/systemd/system/llama-server.service` with `ayymd`'s agent flags:

```ini
[Unit]
Description=llama.cpp server (Qwen4-35B-A3B)
Wants=network-online.target
After=network-online.target nvidia-persistenced.service
# Stop crash-looping if a VRAM change triggers cuBLAS OOM on first request
StartLimitIntervalSec=1800
StartLimitBurst=3

[Service]
Type=exec
User=llama
Group=llama
WorkingDirectory=/var/lib/llama
EnvironmentFile=/etc/llama-server/llama-server.env
Environment=LD_LIBRARY_PATH=/opt/llama.cpp/current
ExecStart=/opt/llama.cpp/current/llama-server \
    --model /var/lib/llama/models/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf \
    --alias qwen4-35b-a3b \
    --host 0.0.0.0 --port 8080 \
    --load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU \
    -ngl 99 -fa on --jinja \
    --temp 1.0 --top-p 0.95 --top-k 20 --min-p 0.0 \
    -c 131072 -np 1 --n-cpu-moe 8 -ctk q8_0 -ctv q8_0 \
    --spec-type draft-mtp --spec-draft-n-max 2 \
    --metrics
# Wait until the model finishes loading (/health flips from 503 to 200)
ExecStartPost=/bin/sh -c 'until curl -fs -o /dev/null --max-time 5 http://127.0.0.1:8080/health; do sleep 2; done'
TimeoutStartSec=600
Restart=on-failure
RestartSec=15
KillMode=control-group

NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=/var/lib/llama
PrivateTmp=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictNamespaces=yes
RestrictSUIDSGID=yes
LockPersonality=yes

[Install]
WantedBy=multi-user.target
```

Compared to the test command in Step 1, this unit adds Qwen4's recommended sampling defaults (`--temp`, `--top-p`, `--top-k`, `--min-p`), `--metrics` for Prometheus scraping, and `--spec-type draft-mtp --spec-draft-n-max 2` for multi-token speculative decoding. On `sigma`, the unit file is identical except `ExecStart` uses `-c 49152 -np 3 --n-cpu-moe 0 -ub 128` and drops the two `--spec-*` flags, since the MTP drafter allocates its own KV cache and compute buffers that `sigma` doesn't have VRAM for with three slots.

If you harden the unit further, watch out for CUDA-specific systemd restrictions. Don't enable `PrivateDevices` or `ProtectClock`, since both block access to `/dev/nvidia*`. Skip `MemoryDenyWriteExecute` as well, because CUDA JIT compilation needs writable-and-executable memory pages.

Enable, start, and verify the service (substituting the token from `/etc/llama-server/llama-server.env`):

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now llama-server
curl -fsS http://127.0.0.1:8080/health
curl -fsS -H "Authorization: Bearer <your-api-key>" http://127.0.0.1:8080/v1/models
```

## Step 4: Restrict port 8080 with `nftables`

Binding to `0.0.0.0` exposes port 8080 to the whole LAN. Even with an API key in place, I lock port 8080 down to loopback, my Kubernetes cluster, and my workstations using a standalone `nftables` table in `/etc/nftables.d/llama-server.nft`:

```text
table inet llama_server
delete table inet llama_server

table inet llama_server {
  set allowed_v4 {
    type ipv4_addr
    flags interval
    auto-merge
    elements = {
      10.42.0.0/16,     # k3s pod CIDR
      192.168.10.20/32, # k3s node IPs
      192.168.10.31/32, # ayymd
      192.168.10.32/32, # workstation
      192.168.10.33/32, # sigma
    }
  }

  chain input {
    type filter hook input priority filter; policy accept;
    tcp dport 8080 jump llama_port
  }

  chain llama_port {
    iifname "lo" accept
    ip saddr @allowed_v4 accept
    counter drop comment "llama-server: source not in allowed_v4"
  }
}
```

Apply and inspect the rules with:

```bash
sudo nft -f /etc/nftables.d/llama-server.nft
sudo nft list table inet llama_server
```

To make this persist across reboots, I run `nft -f /etc/nftables.d/llama-server.nft` from a small oneshot `llama-server-firewall.service` ordered before `llama-server.service` (you can also `include` the file from `/etc/nftables.conf` if `nftables.service` is already managing your host firewall).

If you put this on a Kubernetes node like `ayymd`, never use `flush ruleset` in your nftables file. That would wipe out Cilium's and k3s's networking tables. The `table` plus `delete table` lines at the top replace only `inet llama_server` cleanly. You also need to allow both the pod CIDR and every k3s node IP: a pod scheduled on `ayymd` hits `ayymd:8080` directly from its pod IP, while a pod on another node arrives masqueraded behind that node's IP.

![Traffic flow diagram for table inet llama_server on ayymd showing four paths to TCP port 8080: loopback Alloy traffic accepted via iifname lo, pods scheduled on ayymd accepted via pod CIDR 10.42.0.0/16, pods on other k3s nodes arriving masqueraded behind node IPs accepted via allowed_v4, and any unlisted LAN host dropped.](/images/replacing-ollama-with-llama-server/nftables-k3s-traffic.svg)

## Step 5: Point clients at `llama-server` and retire Ollama

Any OpenAI-compatible client only needs the new `/v1` base URL, the `qwen4-35b-a3b` alias, and the Bearer API key. In my cluster, the keys live in Bitwarden Secrets Manager and sync into Kubernetes Secrets through [External Secrets Operator](/posts/kubernetes-external-secrets/), with the apps deployed via [Argo CD](/posts/argocd/).

### Hermes Agent

In the managed ConfigMap (`/etc/hermes/config.yaml`) for [Hermes Agent](/posts/hermes-agent-on-kubernetes/), I swapped the old Ollama provider for `ayymd`. I also upgraded Hermes to `1.0.0` at the same time. Version 1.0 removed the default subagent step cap, so I pinned `max_iterations` back to `250` and capped concurrent children at `2` based on the single-slot benchmark earlier:

```yaml
model:
  provider: custom:llama-ayymd
  default: qwen4-35b-a3b
  context_length: 131072
providers:
  llama-ayymd:
    base_url: http://ayymd.example.com:8080/v1
    transport: chat_completions
    default_model: qwen4-35b-a3b
    key_env: LLAMA_SERVER_API_KEY
    extra_body:
      temperature: 1.0
      top_p: 0.95
      top_k: 20
      min_p: 0.0
      max_tokens: 16384
agent:
  reasoning_effort: low
delegation:
  max_iterations: 250
  max_concurrent_children: 2
```

### Open WebUI and retiring Ollama

In Open WebUI's Helm values, I disabled Ollama and pointed the OpenAI connection at `sigma`:

```yaml
ollama:
  enabled: false
ollamaUrls: []

openaiBaseApiUrl: 'http://sigma.example.com:8080/v1'
openaiApiKeyExistingSecret: open-webui-llama-server
openaiApiKeyExistingSecretKey: api-key

extraEnvVars:
  - name: DEFAULT_MODEL_PARAMS
    value: '{"reasoning_effort": "off", "temperature": 0.7, "top_p": 0.8, "top_k": 20}'
```

One catch if you're migrating an existing Open WebUI install: Open WebUI stores connections and model defaults in its database (`PersistentConfig`), so environment variables only seed a fresh deployment. On an existing instance, you also need to update the URL and API key under **Admin Settings > Connections**.

Once Hermes and Open WebUI were both talking to the new servers, I scaled Ollama down to `0` and archived its Argo CD manifest, using the same pattern I used when [retiring MinIO](/posts/replacing-minio-with-versity-gateway/). Its PersistentVolume has a `Retain` policy, so the old Ollama models stay on disk until I decide to clear them out.

## Step 6: Monitor `/metrics` and alert on failures

With `--metrics` enabled, `llama-server` exposes a Prometheus endpoint out of the box. I scrape it and probe `/health` with [Grafana Alloy](/posts/grafana-alloy-linux/) and push the series to [Prometheus on my Mac mini](/posts/prometheus-macos/):

```hcl
prometheus.scrape "llama_server" {
  targets         = [{ __address__ = "127.0.0.1:8080", instance = constants.hostname }]
  job_name        = "llm/llama_server"
  scrape_interval = "15s"
  authorization {
    type             = "Bearer"
    credentials_file = "/etc/alloy/llama-server.key"
  }
  forward_to = [prometheus.remote_write.to_prom.receiver]
}

prometheus.exporter.blackbox "llama_server" {
  config = "{ modules: { http_2xx: { prober: http, timeout: 5s } } }"
  target {
    name    = "llama_server_health"
    address = "http://127.0.0.1:8080/health"
    module  = "http_2xx"
  }
}

prometheus.scrape "llama_server_health" {
  targets         = prometheus.exporter.blackbox.llama_server.targets
  job_name        = "llm/llama_server_health"
  scrape_interval = "15s"
  forward_to      = [prometheus.remote_write.to_prom.receiver]
}
```

`/etc/alloy/llama-server.key` holds just the raw bearer token (not the `LLAMA_API_KEY=` prefix) and is readable by the `alloy` user. Because `ayymd` already runs the [in-cluster Alloy DaemonSet](/posts/grafana-alloy-k8s/) and `node-exporter`, the native Alloy unit listens on a separate port (`127.0.0.1:12346`) and scrapes only `llm/*` jobs so nothing duplicates cluster metrics. For GPU VRAM and restart counts, a small systemd timer writes `nvidia-smi` and `systemctl show` output to a `.prom` file for Alloy's textfile collector.

Because those metrics land in my Mac mini Prometheus rather than the in-cluster Prometheus, a Kubernetes `PrometheusRule` can't see them. Instead, I enabled the Grafana alerts sidecar in [kube-prometheus-stack](/posts/kube-prometheus-stack/) and added four Grafana-managed rules:

- **`LLMServerDown`:** `/health` probe fails for 2 minutes (or the host stops reporting).
- **`LLMGPUMemoryLow`:** `nvidia-smi` `memory.free` drops below 30 MiB on `sigma` or 400 MiB on `ayymd` for 1 minute.
- **`LLMRequestsDeferred`:** more than 2 requests queued for 5 minutes.
- **`LLMServerRestarting`:** more than 2 automatic systemd restarts in 1 hour.

All four signals plus token throughput sit on a single Grafana dashboard (`ayymd` shown below, with the flat VRAM line and queue-depth alert threshold at `2`):

![Grafana dashboard for llama-server on ayymd showing top status tiles (/health UP, VRAM free 792 MiB, Restarts (1h) 0, Decode speed per request 0 tok/s), Generation tokens/s and Prompt tokens/s burst charts, Queue depth peaking at 1 processing with 0 deferred below the red threshold line at 2, and a flat VRAM panel showing used memory steady just under 24 GiB with free memory steady near the bottom.](/images/replacing-ollama-with-llama-server/grafana-llama-server-dashboard.png)

I tested recovery and the alert rules before calling the migration done. Stopping `llama-server` tripped `LLMServerDown`, looping five concurrent requests tripped `LLMRequestsDeferred`, and killing the process with `SIGKILL` three times brought the service back in ~20 seconds each time and tripped `LLMServerRestarting`. (If you run that `SIGKILL` test with `StartLimitBurst=3`, run `sudo systemctl reset-failed llama-server` afterward so systemd clears the failure counter.) I skipped testing `LLMGPUMemoryLow` because filling a GPU on purpose just to trip an alert didn't seem worth it. Grafana also doesn't have a contact point configured yet, so right now these only show up in the UI.

Both hosts came back on their own after reboots, and a real multi-step Hermes task kicked off from Telegram with two parallel subagents finished at ~1,800 tok/s prefill (up from ~1,550 tok/s in the benchmark now that `ayymd` runs headless at `--n-cpu-moe 8`) and ~115 tok/s decode.

## Closing thoughts

Ollama was a great way to get started, and I got a lot of mileage out of it. At this point, though, I'm ready to take off the training wheels and tune `llama-server` directly. On 24 GB cards where a few hundred megabytes of VRAM decides whether a model fits, explicit control over MoE offload, KV cache quantization, and slot counts pays off fast.

Running bare-metal under systemd has been rock solid and kept me from fighting container quirks while bringing `sigma` online. I still prefer managing homelab services declaratively in Kubernetes when I can, so once the containerd AppArmor fix lands in k3s, I want to see if I can move `llama-server` back into the cluster without giving up performance or reliability.

As I wrote in my [MacBook Pro post](/posts/how-to-run-local-llms-on-a-macbook-pro/), I'm not married to `llama.cpp` either. Having one inference engine across my MacBook, workstation, and Linux GPU hosts is hard to beat right now, but I'll happily revisit vLLM if a future model or workload calls for it.

## Related posts

- [How to run local LLMs on a MacBook Pro in 2026](/posts/how-to-run-local-llms-on-a-macbook-pro/)
- [Running Qwen3.8 on Kubernetes with an RTX 4090](/posts/qwen-ollama-kubernetes-rtx-4090/)
- [Running Hermes Agent on Kubernetes with Ollama and Telegram](/posts/hermes-agent-on-kubernetes/)
- [A private AI stack on Kubernetes](/posts/private-ai-k8s-stack/)
- [Grafana Alloy on Linux](/posts/grafana-alloy-linux/)
- [Pulling Kubernetes secrets from Bitwarden with External Secrets Operator](/posts/kubernetes-external-secrets/)
- [This week in the homelab- December 12, 2026](/posts/this-week-in-the-homelab-2026-12-12/)

## Sources

- [llama.cpp](https://github.com/ggml-org/llama.cpp)
- [Unsloth Qwen4-35B-A3B GGUF](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF)
- [Hermes Agent documentation](https://hermes-agent.nousresearch.com/)
- [linux_setup repository](https://github.com/acaylor/linux_setup)
