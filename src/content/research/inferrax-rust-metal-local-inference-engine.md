---
title: "Inferrax：纯 Rust + Metal 4.1 独立引擎如何重构 Apple Silicon 大 MoE 本地运行边界"
subtitle: "脱离 Python、MLX 运行时与 llama.cpp，以零预载 mmap、Ghost-LFU-SLRU 专家驻留和零内存 SSD 前缀缓存，把 95B–763B MoE 压进消费级 Mac 统一内存"
slug: inferrax-rust-metal-local-inference-engine
type: research
category:
  - 本地推理
  - AI 基础设施
topics:
  - local-ai
  - inference
tags:
  - inferrax
  - rust
  - metal-4.1
  - apple-silicon
  - moe
  - slru
  - ssd-prefix-cache
  - dflash2
  - deepseek-v4.1
  - mistral-5
  - qwen4
source: "Dev Radar 2026-12-27 + AI Radar 2026-12-27（GitHub 一手仓库/Release/Issues 与 Show HN 社区核验，快照截至 2026-12-31）"
created: 2026-12-27
updated: 2026-12-31
status: evolving
confidence: medium
featured: false
publish: true
radar:
  - dev
  - ai
related:
  - strata-apple-silicon-local-inference
  - on-device-moe-small-model-inference
  - mistral-5-moe-open-weights-fast-follow
  - agentic-kv-cache-trim-and-moe-defer-inference-economics
events:
  - inferrax-release-2026-12
---

# Inferrax：纯 Rust + Metal 4.1 独立引擎如何重构 Apple Silicon 大 MoE 本地运行边界

> [!abstract] 核心判断（TL;DR）
> - **核心变化**：`erfanzar/inferrax` 在 Apple Silicon 本地推理生态中开辟了脱离 Python、MLX 运行时与 `llama.cpp` 的纯 Rust + 原生 Metal 路线，直接读取 MLX SafeTensors 与预打包 `.rax` 权重，并在建仓后 6 天内演进至 `v0.2.0`（支持 6 个模型家族及跨重启零内存 SSD 前缀缓存）。
> - **为什么重要**：它把大型稀疏 MoE 的本地瓶颈从「能否装进整机内存」推进到「有界 GPU 专家缓存 + 路由重叠 I/O + 持久化前缀状态」，使 95B-A7B 级模型（作者 M5 Max 实测约 23.2 GiB 峰值）与 763B 1.4-bit MoE（64 GiB Mac，`0 B` swap）进入消费级 Mac 可运行区间。
> - **决定性差异**：相较 MLX 全量驻留与 `llama.cpp` 依赖 OS `mmap`/GGUF，Inferrax 将「MLX 权重生态兼容性」与「显式 Ghost-LFU-SLRU GPU 专家池 + 零 RAM 占用的 `IRXKV001` SSD 前缀缓存 + Agent CLI 启动器」打包为单一 Rust 二进制。
> - **对当前工作流的影响**：其 OpenAI `/v1/responses` 与 Anthropic `/v1/messages` 服务面及 `launch claude/codex` 集成直接贴合当前主力 AI Coding 工作流的本地兜底场景，但项目极早期且 M1–M4 硬件仍存在多项未关闭的性能与兼容性 Issue，暂不具备替代主力栈的条件。

> [!tip] 当前决策与行动
> - **结论**：持续观察（有 M4/M5 大内存本地 MoE 验证需求时可小范围只读对照测试，暂不纳入默认工具链）
> - **置信度**：中（架构代码、Crate 依赖、Release 演进与社区 Issue 均经 GitHub 与 Show HN 一手核验；但基准吞吐与零 swap 数据几乎全为作者在单一 Apple M5 Max 64 GiB 机器上自述，且 M1–M4 硬件覆盖仍有多个开放缺陷）
> - **触发升级条件**：① 开放的 pre-M5 核心缺陷（如 `#43`、`#53`、`#58`、`#66`）收敛且出现多机型（M2/M3/M4）独立第三方复现基准；② 当前主力 AI Coding 工作流出现明确离线/低成本 30B–95B MoE 本地替代需求；③ Apple MLX 或 `llama.cpp` 主线落地同等有界 SLRU 专家驻留与零内存 SSD 前缀缓存（若发生则下调 Inferrax 路线差异化权重）。

## 01. 问题与核心机制

消费级 Apple Silicon Mac 虽拥有统一内存，但在运行大型稀疏 MoE（Mixture-of-Experts）权重时长期卡在两道硬约束上：第一，macOS 对 GPU wired memory 存在默认上限（32–36 GiB 机型通常仅约 21–27 GiB 可锁页），全量加载 46.55 GiB 磁盘体积的 Mistral Large 5 95B-A7B（每层 512 个路由专家，每 token 激活 10 个）会直接触发 OOM 或巨额 swap——作者在 64 GiB M5 Max 上测得 Apple MLX 全量加载峰值达 42.62 GiB 并伴随 +5.20 GiB swap，LM Studio 则在加载至 55% 时因超过 37.02 GiB 上限而中止；第二，若简单退回 OS 级 `mmap` 换页或朴素 LRU 缓存，长上下文 prefill 阶段一次性扫过大量低频专家会瞬间冲刷掉 decode 阶段的高频热专家，引发严重磁盘抖动（thrashing）。

`erfanzar/inferrax`（`v0.2.0`，Rust 2024 edition，MSRV 1.87）试图通过四层协同机制正面拆解这两个问题：

1. **零外部运行时的纯 Rust + 原生 Metal 栈**：查看 `Cargo.toml` 可确认其依赖极简，仅包含 `memmap2`、`safetensors`、`tokenizers`、`half`、`rustls`/`ring`/`webpki-roots`、`serde`/`serde_json`、`sha2` 以及从作者上游项目 EasyDeL 裁剪引入的纯 Rust 调度器 `vendor/surgecore`，完全不引入 Python、MLX 运行时或 `llama.cpp`。GPU 内核以原生 Metal Shading Language（`native/*.metal`）结合薄 Objective-C 桥接直接调度：在 M5 上启用 Metal 4.1 NAX `tensor_ops::matmul2d` 执行 prefill 与投机验证，decode 走 4-row SIMD 内核；在 M1–M4 上经 `MTLGPUFamilyApple10` 探测跳过仿真 NAX，退回 Metal 4.0 / Metal 3.2 `simdgroup_matrix` 与常驻 GPU MoE 路径（仓库测试套件通过 `EMLX_METAL_VERSION=3` 覆盖 411 项 Metal 3.2 测试）。
2. **零预载 `mmap` + 路由重叠 I/O + Ghost-LFU-SLRU 有界专家池**：`src/experts.rs` 与 `src/checkpoint.rs` 以只读 `mmap` 映射 SafeTensors 或 256 字节对齐的 `.rax` 权重文件，启动时不急加载路由专家，因此短启动耗时可压低至秒级以内（作者口径 Qwen4-35B-A3B 仅 0.22 s）。推理时，约 0.8 ms 的 Metal 路由 pass 先算出当前层 `top_k` 专家 ID，仅针对缓存未命中的专家在后台线程异步拉取权重，与 GPU 上的注意力和共享 FFN 计算重叠执行。GPU 侧采用硬上限的 **Ghost-LFU-SLRU** slab 池管理专家驻留：新加载的 prefill 一次性专家落在试探区，只有高频复用的 decode 热专家晋升至保护区；当投机验证窗口导致单轮淘汰尖峰（`>= 8` 次）时，调度器还会短暂回退 MTP 深度以防止投机放大缓存抖动。在 `v0.2.0` 新增的 DeepSeek-V4.1 763B（384 专家）路径上，引擎进一步以零 `mmap` 的 `pread()` 流式读取 189.1 GiB SSD FP8 Engram 表，配合动态约 28.8 GiB 专家上限，使 64 GiB 机器得以在 `0 B` swap 下运行。
3. **跨重启零内存占用的 SSD 前缀缓存（`IRXKV001`）**：针对长上下文多轮对话与 Agent 工具调用反复重算前缀的痛点，`src/kv_store.rs` 将完整解码器状态（注意力 KV、INT8 KV 缩放因子、DeltaNet/GDN/GDP 递推状态、DeepSeek MLA/索引器/Engram 历史及 MTP 状态）异步原子落盘至 `~/.cache/inferrax/kv-cache`（`0o600` 权限、硬件 `aarch64` CRC32C 校验、默认 `32g` 全局 LRU 磁盘上限，并在 2026-12-29 commit `8d2cb24` 增加可选 AES-256-GCM 加密）。服务冷启动时仅扫描文件头（`0 B` 载荷 RAM 占用），命中前缀时按需延迟加载；若校验检测到文件损坏或截断，则自动删除并透明回退至常规 prefill。
4. **安全护栏化的加载期量化与双协议 Agent 服务面**：针对 Show HN 社区对共享层粗暴量化的质疑，作者在 `v0.1.0` 当日即改为默认保持原始 checkpoint 精度（`--quant` 改为显式开启），并在 4-bit 重置量化下默认保护 `lm_head`、路由器、宽残差混合权重、`.mtp.` 层与路由专家不降精度。同时在服务层内置 OpenAI（`/v1/chat/completions`、`/v1/responses`、`/v1/completions`）与 Anthropic（`/v1/messages`、`/v1/messages/count_tokens`）双协议端点，支持 4×16K 并发共享前缀的 GPU blit 状态克隆（`--cc 4`）、原生 float ViT + 3D MRoPE 视觉输入（Qwen4/Qwen3.5）、PEFT LoRA（`src/lora.rs`），以及面向 `claude`、`codex`、`opencode`、`hermes`、`xerxes` 的一键启动器。

```mermaid
flowchart TD
  subgraph L1["01 磁盘与权重层 (零预载)"]
    direction LR
    ST["MLX SafeTensors / .rax (只读 mmap)"]
    ENG["DeepSeek Engram 表 (零 mmap pread)"]
    SSD["IRXKV001 SSD 前缀缓存 (CRC32C / 可选 AES-GCM)"]
  end

  subgraph L2["02 Rust 调度与缓存控制 (surgecore)"]
    direction LR
    BOOT["冷启动仅扫文件头 (0 B 载荷 RAM)"]
    ROUTE["Metal 路由 Pass (~0.8 ms 选 top_k)"]
    SLRU["Ghost-LFU-SLRU GPU 专家池 (热专家保护)"]
  end

  subgraph L3["03 Apple Silicon GPU (Metal 4.1 / 3.2)"]
    direction LR
    ATTN["注意力 + 共享 FFN 并行计算"]
    MOE["MoE 专家计算 (Miss 异步重叠)"]
    SPEC["投机验证 (DFlash2 / DSpark / MTP)"]
    API["OpenAI & Anthropic SSE + Agent CLI 启动器"]
  end

  SSD -->|"头校验"| BOOT
  BOOT -->|"前缀命中延迟恢复"| ATTN
  ST --> ROUTE
  ROUTE -->|"缓存命中"| SLRU
  SLRU --> MOE
  ROUTE -->|"缓存未命中: 后台异步拉取"| MOE
  ENG --> MOE
  ATTN --> MOE
  MOE --> SPEC
  SPEC -->|"Bit-exact 校验通过"| API
  ATTN -.->|"异步原子落盘"| SSD
```

> 图注：Inferrax 将静态权重 `mmap`、路由驱动的异步缺失专家预取、Ghost-LFU-SLRU 有界 GPU 驻留池与零 RAM 占用的 `IRXKV001` SSD 前缀缓存串联为单二进制推理闭环，避免整模加载触发 macOS swap。

## 02. 纵向演进与关键转折

`erfanzar/inferrax` 在建仓后 9 天内（截至 2026-12-31，其中 `v0.2.0` 于建仓第 6 天发布）完成了从实验性引擎到多家族 MoE 服务平台的快速扩张，但也同步暴露了单机型开发向全系 Apple Silicon 扩散时的工程摩擦：

| 时间 | 关键节点 | 变化 | 为什么重要 |
| --- | --- | --- | --- |
| 2026-12-22 | GitHub 仓库创建 | 公开纯 Rust + Metal 4.1 引擎（MIT 许可），最初目标为在 32–36 GiB Mac 跑 95B-A7B MoE | 确立「直接读 MLX SafeTensors + 脱离 Python/MLX/llama.cpp」的第三路线 |
| 2026-12-23 | `v0.1.0` 发布 + Show HN `#51022963`（338 分 / 109 评） | 展示 Mistral 5 95B-A7B `23.19 GiB` 零 swap 与 Qwen4 DFlash2 274.9 tok/s；社区随即指出短提示基准失真、缺少 KLD 与 M1–M3 性能瓶颈 | 社区压力迫使项目当日将 `--quant` 改为显式开启、补齐 `examples/quant_kld.rs` 全词表 KLD 评测并开放 Metal 4.0 批处理 prefill |
| 2026-12-26 | `v0.1.1` 发布 | 引入可复用 `OpsTape`（`MTL4` 原语）、Inkling-2-Mini、INT8 KV 缓存、`.rax` 预打包与纯 Rust HF 客户端、4×16K 并发 GPU blit 克隆及 `launch` 启动器 | 从「单模型内核实验」跃迁为可复用的模块化引擎与 Agent CLI 服务底座，并通过 `MTLGPUFamilyApple10` 探针规避 M1–M4 仿真 NAX |
| 2026-12-28 | `v0.2.0` 发布 | 新增 DeepSeek-V4.1 763B（64 GiB 零 swap）、Muse Glimmer 1.5 30B、`IRXKV001` 零内存 SSD 前缀缓存（最高 45.6× 跨重启 TTFT 加速）及官方 HF `.rax` Hub | 验证了 SLRU + SSD 流式架构向 763B 级超大规模 MoE 与跨重启持久化状态的可扩展性 |
| 2026-12-29 至 12-31 | 高频修复与外部 PR 涌入（1,140 星 / 97 Fork / 34 Open Issues） | 合并外部 PR（`#48`）、新增 SSD 缓存 AES-256-GCM 加密（`8d2cb24`）及 M1–M4 修复（`a44f43d`、`c544b4f`）；同时收到 M4 Max 2.5 tok/s（`#58`）、M1 Ultra Claude Code 行为异常（`#43`）与 Qwen4 间歇报错（`#66`）等报告 | 标志项目从作者单人 M5 环境快跑进入多机型真实硬件排障与社区硬化阶段，稳定性尚在爬坡 |

**未来可能路径（条件分析）**：

- **路径 A（成为 Apple Silicon 大 MoE 原生 Rust 事实备选）**：若 M1–M4 关键性能/正确性缺陷（`#43`、`#53`、`#58`、`#66`）在后续小版本收敛，社区 PR 引入的 `cargo-fuzz`（`#51`）、Loom 并发验证（`#57`）与 `cargo-audit`（`#52`）落地 CI，且出现多机型独立第三方长上下文复现基准，则 Inferrax 有望成为 32–64 GiB Mac 运行 35B–763B 稀疏 MoE 的首选原生引擎之一。
- **路径 B（收缩为 M5+ 新硬件专用高性能利基）**：若 Metal 4.1 NAX 硬件张量加速与 M1–M4 非 NAX 路径的吞吐鸿沟难以拉平（例如 M3/M4 在常规模型上持续落后于 Splash/MLX），且团队精力主要围绕 M5 新模型跟进，则其优势将长期局限于最新一代高配 Mac。
- **路径 C（差异化机制被主流生态吸收）**：若 Apple MLX、oMLX/LM Studio Splash 或 `llama.cpp` 主线跟进实现同等「Ghost-LFU-SLRU 有界 GPU 专家池 + 零 RAM 跨重启 SSD 前缀缓存」，Inferrax 作为独立小众引擎的维护成本（每来一个新架构都要手写 Rust 图与 Metal Shader）将重新凸显，生态位向轻量单二进制与 `.rax` 分发收窄。

## 03. 横向对比与生态位

在 Apple Silicon 本地推理生态中，Inferrax 并非简单的「又一个前端壳」，而是直接与底层运行时竞争的独立引擎。其与三大主流/新兴路线的核心结构差异如下：

| 维度 | Inferrax（`v0.2.0`） | Apple MLX 生态（`mlx-lm` / LM Studio Splash / oMLX） | `llama.cpp` 生态（`llama-server` / Ollama） | Strata（Apple Silicon MoE 拆分路线） |
| --- | --- | --- | --- | --- |
| 实现与运行时依赖 | 纯 Rust + 原生 Metal 4.1/4.0/3.2，零 Python/MLX/`llama.cpp` | Python/C++ MLX 运行时（或打包进桌面端） | C/C++ 跨平台引擎 + Metal/CUDA/Vulkan 后端 | 面向消费级硬件的大 MoE 拆分/卸载推理工具 |
| 权重格式 | 直接读 MLX SafeTensors、`.rax` 预打包、HF 仓库（不读 GGUF） | MLX 社区 SafeTensors checkpoint | GGUF 生态（覆盖面最广） | 侧重极低比特量化（如 1-bit / UD-IQ1-S）与拆分加载 |
| 大 MoE 内存机制 | 零预载 `mmap` + 路由重叠异步 I/O + Ghost-LFU-SLRU GPU 硬上限池 | 默认偏整模驻留，大 MoE 易触碰 wired 上限或 swap | 依赖 OS `mmap` 与分层 offload，无专用 SLRU 专家保护 | 通过模型拆分与极低比特压低驻留占用 |
| 长上下文与缓存 | `IRXKV001` 零内存 SSD 持久化前缀缓存（CRC32C + 可选 AES-GCM）+ INT8 KV | 多为内存态前缀缓存（不同封装实现各异） | KV cache 驻留内存/量化，支持 prompt cache 文件但状态覆盖模型机制异构 | 以单机可运行大参数量为优先 |
| 模型架构覆盖 | **窄而深**：6 个重点家族（DeepSeek-V4.1/V3、Mistral 5、Qwen4、Qwen3.5、Muse Glimmer 1.5、Inkling-2） | **极广**：社区转换覆盖绝大多数主流开源模型 | **最广**：几乎全量开源模型与多端硬件 | 聚焦特定大 MoE 与低比特组合 |
| 硬件与平台覆盖 | **仅限 Apple Silicon macOS**（M5 为主，M1–M4 硬化中） | 全系 Apple Silicon macOS | 跨平台（macOS / Linux / Windows / GPU） | 支持 Apple Silicon 及跨硬件路线 |
| 服务与 Agent 对接 | OpenAI（含 `/v1/responses`）+ Anthropic `/v1/messages` + `launch` CLI 启动器 | 提供 OpenAI/Anthropic 兼容端点（视前端封装） | 成熟 OpenAI 兼容 API 与 Ollama CLI 生态 | 以本地推理验证与服务为主 |
| 成熟度与许可 | 极早期（创建 9 天）；MIT（含 Apache-2.0 裁剪依赖 `surgecore`） | 较成熟（Apple 官方框架 + 广泛商业/开源前端） | 极成熟（工业级基线） | 早期演化中 |

**决定性差异**：

1. **「保留 MLX 权重生态 + 换掉运行时与内存模型」**：过去想摆脱 Python/MLX 运行时，往往意味着迁移到 `llama.cpp` 的 GGUF 生态；Inferrax 直接复用 Hugging Face 上现成的 MLX SafeTensors 权重（并支持自打包 `.rax`），把工程预算全部押在 Apple Silicon 专属的 Metal 4.1/3.2 内核与有界 SLRU 内存治理上。
2. **从「防 OOM」升级到「跨重启零 RAM 前缀状态复用」**：对于动辄 20K–100K 上下文的编码 Agent 会话，冷启动重算 prefill 是比 decode 吞吐更致命的延迟来源。`IRXKV001` 将包含 GatedDeltaNet、MLA 与 MTP 在内的异构解码器状态完整落盘并在重启时保持 `0 B` 载荷 RAM 读取，这是传统仅存注意力 KV 的缓存方案难以直接平移的工程点。
3. **窄架构高优化 vs 广覆盖稳定性的经典取舍**：因为每个架构都需要手写 Rust 计算图、状态编解码器与 Metal Shader，Inferrax 在受支持的 6 个模型家族上能压出极高的极限速度（作者 M5 Max 实测 Qwen4 INT8+DFlash2 达 320.6 tok/s、Inkling-2-Mini 16K 内存占用 19 GiB 对 MLX 46 GiB），但代价是长尾模型零支持且新架构边角 bug 需要逐个收口。

**哪些东西没有改变**：

- **物理带宽与算力代差没有被软件魔法消除**：M5 独有的 Metal 4.1 NAX `tensor_ops::matmul2d` 硬件能力无法在 M1–M4 上凭空复现；在非 NAX 芯片上，prefill 与投机验证的加速幅度必然受制于硬件代际。
- **高并发异构请求仍受专家并集约束**：作者在 Show HN（`#51026298`）坦承，所有并发请求共享同一个 SLRU 专家池，面对 512 专家的 Mistral 5 95B-A7B，若 4 个不相关提示词同时把活跃专家并集撑破 `--expert-cap`（如 12–16 GiB），仍会触发 SLRU 淘汰与 SSD 读取，只是通过回退投机深度来防止雪崩。
- **独立引擎的稳定性债仍需时间偿还**：单人高速迭代加 AI 辅助开发带来的测试盲区已在 12 月 28–31 日的真实多机型 Issue（如 `#43`、`#44`、`#53`、`#58`、`#66`）中集中显现，不能用 9 天内的高星标与单机跑分替代长期稳定性验证。

## 04. 对当前工作流的影响

结合当前真实开发环境（Apple Silicon 本地环境、以 Antigravity / OpenClaw / Claude Code / VS Code Insiders / Ghostty 为核心的 AI Coding 工具链、以及以云端前沿 API 与 CLI 混合为主的模型栈），Inferrax 的潜在影响呈现明显的「接口高度对齐、工程成熟度尚未达标」特征：

- **最直接的契合点在于 AI Coding 本地兜底与离线长上下文**：Inferrax 原生提供 Anthropic `/v1/messages`、OpenAI `/v1/responses`（适配 Codex CLI）与 `inferrax launch claude|codex|opencode` 启动路径，叠加 `IRXKV001` SSD 前缀缓存，理论上非常契合「系统提示词 + 大代码库上下文跨会话复用」的本地编码辅助或离线飞行场景。若本地 Apple Silicon 设备配备 32–64 GiB 统一内存，它提供了一条不装 Python/Conda、纯单二进制运行 Qwen4-35B-A3B 或 Mistral 5 95B-A7B 的轻量路径。
- **当前阶段不可替代主力云端模型栈**：一方面，当前工作流的核心编码与架构任务高度依赖云端前沿模型的高推理质量与稳定工具调用，且仓库内未确认存在必须本地托管 30B–95B MoE 的生产服务；另一方面，GitHub `#43` 已真实报告了在 M1 Ultra（macOS 26.6.2，Metal 4.0）对接 Claude Code 时的关键体验缺陷——包括 thinking 持续跑到上下文上限、`/v1/messages` 忽略 `--effort` 参数、以及客户端中断请求后 GPU 仍继续算完；`#44` 与 `#66` 也表明 Qwen4-35B-A3B 在长上下文投机与常驻 GPU MoE 路径上仍有间歇错误。
- **供应链与安全姿势需保持审慎**：虽然纯 Rust 单二进制、只读 `mmap`、`0o600` 缓存权限及可选 AES-256-GCM 磁盘加密在安全设计上比随意拼装的 Python 运行时更克制，但官方 `.rax` Hub 的预打包文件属于第三方发布物（需用 `inferrax inspect --verify` 核验 SHA-256），且项目尚在推进 `cargo-audit`（`#52`）与 HTTP/工具调用解析器 fuzzing（`#51`），在未完成加固前只宜绑定 loopback（`127.0.0.1`）做本地隔离测试。

## 05. 一手证据与事实边界

### 已核验一手资料

| 来源 | 类型 | 核验内容 | URL |
| --- | --- | --- | --- |
| `erfanzar/inferrax` GitHub API 元数据 | GitHub 仓库元数据 | 核验创建时间 `2026-12-22T23:17:36Z`、最近推送 `2026-12-29T16:23:38Z`、截至 2026-12-31 为 `1,140` 星 / `97` Fork / `34` Open Issues、MIT 许可、主语言 Rust | https://github.com/erfanzar/inferrax |
| `README.md` 与 `Cargo.toml` | 官方文档 / 源码配置 | 核验 `v0.2.0`、Rust 2024 edition / MSRV 1.87、纯 Rust 依赖清单（无 Python/MLX/`llama.cpp`）、6 个支持架构、`.rax` Hub、`IRXKV001` 机制、411 项 Metal 4.1/3.2 测试及 M1–M4 硬件验证未完声明 | https://github.com/erfanzar/inferrax/blob/main/README.md |
| `BENCHMARKS.md` | 官方基准文档 | 核验全部测试前提（Apple M5 Max 40-core GPU / 64 GiB / macOS 27.3 / Metal 4.1，greedy，Mach `phys_footprint`）、DeepSeek-V4.1 / Mistral 5 / Qwen4 / Muse Glimmer 1.5 / Inkling-2-Mini / SSD 缓存与 `quant_kld.rs` 全词表 KLD 数据 | https://github.com/erfanzar/inferrax/blob/main/BENCHMARKS.md |
| `LICENSE` 与 `vendor/surgecore/README.md` | 许可文件 | 核验主仓为 MIT License（Copyright 2026 Erfan Zare Chavoshi）；内置裁剪调度器 `vendor/surgecore` 源自 `erfanzar/EasyDeL`（commit `bd9785dd`），许可为 Apache-2.0 | https://github.com/erfanzar/inferrax/blob/main/LICENSE |
| GitHub Releases（`v0.1.0` / `v0.1.1` / `v0.2.0`） | 官方发布日志 | 核验 2026-12-23、12-26、12-28 三个正式版本的演进范围、`MTLGPUFamilyApple10` 探针、`OpsTape` 与 SSD 前缀缓存落地节点 | https://github.com/erfanzar/inferrax/releases |
| 近期 Commits（至 `cf96bb0`） | 源码提交记录 | 核验 12-28 至 12-29 密集提交：M1–M4 修复（`a44f43d`）、pre-M5 `simdgroup_matrix` 64×64 GEMM（`c544b4f`）、SSD 缓存 AES-256-GCM 加密（`8d2cb24`）、`surgecore`/HTTP fuzz 测试（`f3030ab`）及外部 PR `#48` 合并 | https://github.com/erfanzar/inferrax/commits/main |

### 补充与社区讨论

- **Show HN 首发讨论（`#51022963`，2026-12-23，截至 12-31 为 338 分 / 109 评）**：https://news.ycombinator.com/item?id=51022963
  - **硬件正反单点反馈**：M5 Ultra 用户 `dpweb` 报告 Qwen4-35B-A3B 达 `433 tok/s`；M3 MacBook Pro 用户 `shagrath` 报告速度慢于 Splash；M5 Max 64 GiB 用户 `blobinabottle` 报告运行 `nanochonk` 仅 `0.2 tok/s`（对比 oMLX 约 `90 tok/s`）；`heywire` 报告默认 HF 缓存符号链接加载报错（作者确认为 `fs::symlink_metadata` 缺陷）。
  - **方法学与透明度争议**：`throwdbaaway` 质疑量化缺少 KLD 评测、`Aurornis` 批评初始 41/54-token 提示词基准偏离真实长上下文；作者在回应中承认仅本地拥有 M5 Max/Pro、承认短提示对比中 LM Studio 使用了 chat template 而自身脚本为裸 token（非严格同口径）、并承认其 AI 代理 harness 失控自动回复了多条 HN 评论。
- **GitHub Issues 多机型真实排障记录（截至 2026-12-31）**：https://github.com/erfanzar/inferrax/issues
  - `#58`（open，M4 Max 上 Muse Glimmer 1.5 30B prefill 仅 `~2.5 tok/s`）、`#53`（open，M4 Max 上 Qwen4 超过 2.5K token 卡顿及 Metal 4.0 编译失败，已在 `a44f43d` 部分修复）、`#47`（open，M2 Pro 上 Mistral 5 oQ2e 冷 prefill 回退）、`#44`（open，Qwen4 + DFlash2 22.7K 长提示输出损坏）、`#43`（open，M1 Ultra 128 GB 对接 Claude Code 的 4 项问题）、`#66`（open，Qwen4 常驻 GPU MoE 间歇 `invalid resident selection` 报错）。

> [!warning] 事实边界与未确认项
> 1. **基准数据的单机自述属性**：正文引用的吞吐（如 320.6 / 274.9 tok/s）、峰值内存（23.19 GiB / 19 GiB）、`0 B` swap、KLD 与跨重启最高 45.6× 加速比，全部源自作者在单台 Apple M5 Max（64 GiB，macOS 27.3，Metal 4.1）上的 `README.md` / `BENCHMARKS.md` 自述，尚未经过独立第三方多机型同口径复现；且作者本人已说明短提示下与 LM Studio Splash 的对比存在 chat template 与裸 token 的口径差异，**不得直接作为跨硬件排名依据**。
> 2. **pre-M5 硬件（M1–M4）覆盖未完成**：作者公开确认本地仅有 M5 Max / M5 Pro，README 明确标注「M1-M4 coverage is still being verified on hardware」，且截至 2026-12-31 仍有 `#43`、`#47`、`#53`、`#58` 等多条 pre-M5 性能与功能缺陷处于开启状态。
> 3. **社区单点不可外推**：Show HN 上的 `433 tok/s`（M5 Ultra）、慢于 Splash（M3）与 `0.2 tok/s`（M5 Max `nanochonk`）均属碎片化用户单点，模型版本、编译 commit 与参数不一致，仅作风险与波动信号，不构成统计结论。
> 4. **许可与代码治理边界**：主仓为 MIT License，但内嵌 `vendor/surgecore` 声明为 Apache-2.0（复用或二次分发需同时遵循两项许可的版权声明与义务条款）；项目创建仅 9 天、存在高强度 AI 辅助开发与社区 PR 仍在补齐 fuzz/audit 门禁的阶段特征，生产稳定性尚未证实。

## 06. Action Items

| 时机 | 具体行动 | 目标与验收标准 |
| --- | --- | --- |
| 条件触发（硬件匹配） | 若在 Apple Silicon 本地环境确需离线运行 35B–95B MoE，且目标机型已确认无对应未解阻塞 Issue（先核查 `#43`/`#53`/`#58`/`#66` 状态），从源码 `cargo build --release --locked` 编译并仅绑定 `127.0.0.1`，在 **同模型、同提示词、同上下文长度（含 16K+）** 下对照现有 MLX / `llama.cpp` 引擎实测 TTFT、decode 速度、Mach `phys_footprint` 与 swap | 获取本机真实可比数据，验证有界 SLRU 与 SSD 前缀缓存在自有硬件上的净收益，而非依赖 M5 Max 自述数字 |
| 条件触发（稳定性门禁） | 待 Inferrax 满足「`#43`/`#44`/`#53`/`#58`/`#66` 关键缺陷关闭 + CI 落地 `cargo-audit`/fuzz 门禁 + 至少 2 份 pre-M5 第三方独立复现报告」后，再评估是否将其作为 Claude Code / Codex 本地兜底后端纳入日常工具链 | 避免在项目创建初期（< 1 个月）过早承担未收敛引擎的排障与集成成本 |
