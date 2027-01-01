---
title: Graphiti 1.0 与 MCP Server 2.0：时序知识图谱如何收紧智能体记忆边界
subtitle: 拆解 getzep/graphiti 如何借 Core 1.0.1 仓储命名空间、双时态失效机制、显式 group 隔离与 orjson 供应链替换，把动态图谱记忆推向可控工程阶段
slug: graphiti-temporal-knowledge-graph-mcp-v2
type: research
researchType: architecture
verdict: trial
category:
  - 智能体与编码
  - 工程与生态
topics:
  - agent-systems
  - rag-knowledge
  - ai-security
tags:
  - Graphiti
  - Zep
  - MCP
  - Temporal-Knowledge-Graph
  - FalkorDB
  - Neo4j
  - Relate
  - meteorjson
  - orjson
  - Pydantic
watchRepos:
  - getzep/graphiti
source: Radar 2027-01-01（GitHub 源码配置/MIGRATION.md/Releases/Commits/Open Issues + arXiv 2501.13956 + HN 核验）
created: 2027-01-01
updated: 2027-01-01
status: evolving
confidence: medium
featured: false
publish: true
radar:
  - agent
  - dev
related:
  - leviathan-agent-deep-memory
  - hermes-agent-multi-model-terminal-and-skills-architecture
  - mcp-server-security-vulnerability-pattern
  - agent-sandbox-self-hosted
---

# Graphiti 1.0 与 MCP Server 2.0：时序知识图谱如何收紧智能体记忆边界

> [!abstract] 核心判断（TL;DR）
> - **核心变化**：`getzep/graphiti` 在 2026 年 12 月连续发布 `graphiti-core 1.0.1` 与 `mcp-v2.0.0`，完成公开 API 稳定化、MCP 协议层全量强制显式 `group` 隔离，以及面向 `orjson` 未修补漏洞的 `meteorjson` 供应链替换。（嵌入式零服务图库 `Relate` 驱动实际由更早的 `v0.32.0` 引入，非 1.0.1 / mcp-v2.0.0 发布成果，见 1.2 节与 02 节演进表。）
> - **为什么重要**：它把 AI Agent 长期记忆从「静态文档块 RAG」或「单文件 Markdown 笔记」推进到支持事实双时态失效、可追溯原始事件且具备明确命名空间隔离契约的工程接口，直接回应了多任务 Agent 记忆串扰与事实过时两大核心痛点。
> - **决定性差异**：相较静态批处理式 GraphRAG 与纯词法全文检索（如 Leviathan），Graphiti 在不重算全图的前提下维护「事件有效时间 + 写入事务时间」双时态边，并通过 `graphiti.nodes` / `graphiti.edges` 仓储边界与每次 MCP 调用必传 `group_id` 收敛隔离语义；但代价是高度依赖强结构化输出模型与异步写入链路。
> - **对当前工作流的影响**：可作为主力 AI Coding 工作流的本地 MCP 记忆后端在受限环境试用（仅限 `127.0.0.1` 或 `stdio` 模式），用于验证跨会话需求决策与架构变更追踪；但不应替代纯文本/Markdown 主知识库，更不可直接暴露至非可信网络。

> [!tip] 当前决策与行动
> - **结论**：测试验证（限定在本机 `127.0.0.1` 的 FalkorDB 单容器或嵌入式 `Relate` 环境中验证 MCP 2.0 显式 `group_id` 隔离、结构化提取稳定性与 Token 成本，不直接替代现有 Markdown/Obsidian 长期知识库）
> - **置信度**：中（仓库 `pyproject.toml`、`mcp_server/pyproject.toml`、`MIGRATION.md`、`mcp_server/README.md`、近期 Releases/Commits、高讨论度 Open Issues 与论文 `arXiv:2501.13956` 均经一手核验；但本次未在本机实跑 `1.0.1` / `mcp-v2.0.0` 的提取延迟、写入吞吐与小模型失败率基准，论文中的 DMR / LongMemEval 指标为 2025 年 1 月 Zep 作者自测结果，缺少针对 1.0 版本的独立第三方复测）
> - **触发升级条件**：① 本地控变量实验证实 `json_schema` / `json_object` 抽取在主力云端模型上连续 50+ 条跨会话事件无静默丢弃（核验 `#1707` 与 `3d9af70` 修复效果）且单条写入成本可控；② 跨项目架构演进查询（事实失效回溯）显著优于现有 Markdown 检索或 SQLite FTS5；③ 团队或个人多 Agent 协作明确出现跨会话状态冲突且需要结构化实体图谱支撑。

## 01. 问题与核心机制

长期运行的 AI Agent 在记忆层面临两类常见失真：一类是**时间失真**——传统向量 RAG 与静态图谱（如批处理式 GraphRAG）擅长回答静态文档里写了什么，却难以表达「某条偏好、接口契约或人员职责在 3 月成立、6 月被新结论推翻」；另一类是**边界失真**——当多个项目、多个会话或不同 Agent 共用同一套 MCP 记忆服务时，隐式默认命名空间与缺少组别校验的 UUID 操作会导致记忆交叉污染，甚至越权读取和删除他组事实。

`getzep/graphiti`（建仓于 2024-08-08，截至 2027-01-01 累计 34,086 Stars、3,554 Forks、624 Open Issues，Apache-2.0 协议）给出的工程解法，是将「三层双时态图谱数据模型」「可插拔多后端仓储抽象」「强制显式分组的 MCP 2.0 协议层」以及「针对传递依赖的供应链覆写机制」拆分为四层协同架构。

### 1.1 三层图谱与双时态事实失效机制

根据仓库 `README.md` 与原作者论文（`arXiv:2501.13956`，2025-01-20），Graphiti 将动态知识图谱 `G = (N, E, phi)` 组织为三个逐级抽象的子图，并在语义层引入双时态模型：

- **情节子图（Episode Subgraph，`G_e`）**：以 `EpisodicNode` 无损保存原始输入单元（支持 `message`、`text`、`JSON` 三种格式），每条情节携带参考时间戳 `t_ref` 用于锚定相对时间表达（如「下周四」「两周后」）。`EpisodicEdge` 建立原始情节与派生实体之间的双向索引，保障任何派生事实均可回溯到原始出处；在 `1.0` 数据模型中还包含 `SagaNode`、`HasEpisodeEdge` 与 `NextEpisodeEdge`，用于串接长程事件序列。
- **语义实体子图（Semantic Entity Subgraph，`G_s`）**：写入新情节时，系统结合当前内容与前序窗口上下文提取 `EntityNode` 及其演化摘要，并将实体名嵌入向量空间，结合全文检索召回候选节点交由 LLM 做实体消歧合并；随后提取带有效期窗口的语义三元组 `EntityEdge`。与普通时间戳不同，Graphiti 维护两条独立时间轴——事件在真实世界发生与失效的有效时间轴 `T`，以及数据写入图库的事务审计时间轴 `T'`。当新事实与已有边冲突时，旧边不会被物理删除，而是被标记失效（edge invalidation），从而同时支持「当前什么为真」与「历史某时刻什么为真」两类查询。
- **社区子图（Community Subgraph，`G_c`）**：通过 `CommunityNode` 与 `CommunityEdge` 聚合强连通实体簇并生成高层摘要。值得关注的是，`mcp-v2.0.0` 将社区构建从 `add_memory` 写入路径中剥离，移除了 `update_communities` 参数，改为显式调用 `build_communities(group_ids=...)` 按需刷新，以降低单次写入延迟与 LLM 开销。
- **可约束本体与本地抽取扩展**：核心库支持开发者用 Pydantic 模型预定义实体与边类型（prescribed ontology），也可以从数据中自发归纳（learned ontology）。在 `mcp-v2.0.0` 默认配置中，内置了 10 类带富属性模型的实体类型（`Preference`、`Requirement`、`Procedure`、`Location`、`Event`、`Person`、`Organization`、`Document`、`Topic`、`Object`），从过去无属性节点切换为带描述等类型化属性的提取模式。

### 1.2 Core 1.0.1 源码架构、仓储重构与存储后端矩阵

审阅根目录 `pyproject.toml`（`graphiti-core 1.0.1`，`requires-python = ">=3.11,<4"`）与 `MIGRATION.md`，可以看到 `1.0` 版本最实质的内部工程重构集中在三个方面：

- **从 Active Record 转向仓储命名空间**：`0.x` 时代数据库操作直接挂在数据模型类上（如 `Node.save(driver)`、`EntityEdge.get_by_uuid(driver, uuid)`）。`1.0.1` 将模型类收敛为纯数据与辅助逻辑，把持久化接口统一迁入 `graphiti.nodes.{episode,entity,community,saga}` 与 `graphiti.edges.{episodic,entity,community,has_episode,next_episode}` 命名空间。同时明确了向量更新语义：`save()` 会调用当前配置的 embedder 重新生成嵌入后再落库，若需保留调用方预计算嵌入则必须显式走 `save_bulk([...])`。
- **统一混合检索入口 `Graphiti.search`**：合并旧版分散的 `search`、`search_`、`_search` 以及四套独立枚举，收敛为单一异步入口 `graphiti.search(query, *, group_ids, scope, search_methods, reranker, ...)`，默认结合 `bm25`、余弦相似度与图谱 BFS 游走，并支持 RRF（倒数排名融合）、基于 `center_node_uuid` 的节点距离重排，或显式指定 OpenAI / Gemini / 本地 BGE Cross-Encoder 重排。
- **轻量嵌入式后端取代 Kuzu**：从 `pyproject.toml` 的可选依赖组可见，Graphiti 当前支持四条存储后端路线——`neo4j>=5.26.0`（核心默认依赖）、`falkordb[hiredis]>=1.8.0,<2.0.0` 与嵌入式 `falkordblite>=0.5.0`（限定 Python 3.12+，`falkordblite` 对 `redis` 的约束口径为 `redis<9`（实际意图是锁定 `redis-py` 到不会破坏嵌入式 FalkorDB 服务启动行为的版本区间；需回查上游 `pyproject.toml` 确认该上界具体指向 8.x 还是 9.x 的哪一版破坏性变更，本文章按「锁定 <9 避免破坏嵌入式启动」表述，`redis<9` 允许安装 8.x 与「8.x 破坏启动」的说法存在矛盾，见第五节边界说明待核））、Amazon Neptune + OpenSearch（`neptune` extra），以及 `0.32.0` 新增的纯进程内嵌入式图库 `relate-db==1.0.1`（无需独立数据库服务，支持 `:memory:` 或文件路径持久化）。与此同时，`v0.32.0`（`#2151`）正式移除了 Kuzu 驱动。可选依赖中还包含 `gliner2>=1.2.0`、`sentence-transformers>=3.2.1` 及 OpenTelemetry（`opentelemetry-api/sdk`）追踪链路。

### 1.3 MCP Server 2.0.0 协议收口与供应链硬化

对比 `mcp_server/pyproject.toml`、`mcp_server/README.md` 与 `mcp-v2.0.0` 发布说明，2.0 的演进重心不在堆砌新工具，而在**收紧多租户隔离边界与传递依赖安全**：

- **强制显式 `group` 契约**：移除了服务端全局默认分组配置（`--group-id`、`GRAPHITI_GROUP_ID`、`graphiti.group_id`）。所有读写图数据的 MCP 工具都必须在每次调用时显式传入分组标识，例如 `add_memory` 必传 `group_id`，`search_nodes` 与 `search_memory_facts` 必传 `group_ids`。这一协议层破坏性变更建立在 `v0.32.0` / `mcp-v1.1.5`（`#2178`）的安全修复之上——内核层所有按 UUID 查询或删除操作现在均强制校验归属组，跨组 UUID 访问直接抛出 `NodeNotFoundError` / `EdgeNotFoundError` 而不返回或修改数据。
- **传输协议收敛与诚实的安全边界声明**：`mcp-v2.0.0` 移除旧版 `sse` 传输，统一为 Streamable HTTP（默认 `http://localhost:8000/mcp/`）与 `stdio`。更值得注意的工程诚实度在于，`mcp_server/README.md` 在顶部直接声明该 MCP Server 是**参考实现**——**无认证、无鉴权、无提示注入防护**，且这些省略是有意为之；任何可达端口的调用方都可读写或删除全库数据，禁止暴露在不可信网络中，仅应保持 `127.0.0.1` 绑定或本地 `stdio` 通信。
- **`[tool.uv]` 级供应链漏洞覆写**：在 `pyproject.toml` 与 `mcp_server/pyproject.toml` 的 `[tool.uv]` 段中，维护团队显式注释为排除 **Trail of Bits / OpenAI 2026-12-10 公告涉及的未修补 `orjson`**（经由 `langsmith` / `langgraph-sdk` / `voyageai` 传递引入），使用 `override-dependencies` 将 `orjson` 条件排除（限定为永假环境标记），并改由 `meteorjson[orjson]==3.13.0` 提供兼容 shim；同时约束 `pillow>=13.0.0`，并在 2026-12-30 合入 `#2438` 集中处理 79 条 Dependabot 安全告警。

```mermaid
flowchart TD
  subgraph L1["01 Agent 与客户端接入层 (MCP 2.0 协议契约)"]
    direction LR
    CLI["MCP 客户端 (stdio / Streamable HTTP /mcp/)"]
    GRP["每次调用强制显式传入 group_id / group_ids"]
  end

  subgraph L2["02 异步摄取与双时态构建引擎 (graphiti-core 1.0.1)"]
    direction LR
    Q["异步情节队列 (add_memory / add_episode)"]
    EXT["结构化抽取与消歧 (json_schema / json_object + Pydantic 本体)"]
    INV["双时态对齐与冲突边失效 (有效时间 T + 事务时间 T')"]
  end

  subgraph L3["03 仓储命名空间与安全隔离层"]
    direction LR
    NS["graphiti.nodes.* / graphiti.edges.* 强制 group 校验"]
    SUP["供应链覆写层 (meteorjson 3.13.0 替换 orjson + Pillow>=13)"]
  end

  subgraph L4["04 混合检索与可插拔图谱存储层"]
    direction LR
    RET["统一 Graphiti.search (BM25 + 向量 + BFS + RRF/Cross-Encoder)"]
    DB["图存储后端 (FalkorDB 默认容器 / Neo4j / Relate 嵌入式 / Neptune)"]
  end

  CLI --> GRP
  GRP --> Q
  Q --> EXT
  EXT --> INV
  INV --> NS
  NS --> DB
  GRP --> RET
  RET --> NS
  RET --> DB
  SUP -.-> EXT
  SUP -.-> NS
```

## 02. 纵向演进与关键转折

从仓库近两年的演进轨迹来看，Graphiti 正在经历从「研究驱动的动态图谱实验库」向「分层清晰、商业边界明确、接口可长期兼容的工程底座」转型。尤其在 2026 年 11 月至 12 月底的五周内，项目密集完成了驱动大换血、组隔离加固、1.0 API 定型与 MCP 2.0 升级四个关键拐点。

| 时间节点 | 版本 / 提交 | 核心变更与工程意义 |
| --- | --- | --- |
| 2024-08-08 | 仓库创建 | `getzep/graphiti` 开源，确立基于动态图谱与情节溯源的 Agent 记忆方向 |
| 2025-01-20 | `arXiv:2501.13956` | 发表 Zep/Graphiti 架构论文，系统定义三层子图、双时态模型与 DMR/LongMemEval 评测 |
| 2026-11-23..24 | `v0.32.0` / `v0.32.1` & `mcp-v1.1.4` / `1.1.5` | 移除 Kuzu 驱动（`#2151`）、新增嵌入式 `Relate` 驱动；落地跨组 UUID 隔离安全修复（`#2178`）；明确 Zep（Konig 企业托管层）与 Graphiti（自托管框架）产品边界（`#2053`） |
| 2026-12-17 | `v1.0.1` | 首个稳定 1.0 API，承诺 SemVer（`0.32.x` 仅修 CVE，更早 `0.x` 停维）；引入 `nodes`/`edges` 仓储命名空间、统一 `Graphiti.search` 与 Agent 可执行的 `MIGRATION_PROMPT.md` |
| 2026-12-27 | `mcp-v2.0.0` | 升级 Core `1.0.1`，所有工具强制显式 `group`、弃用 `sse` 转 `/mcp/`、解耦 `build_communities`，双 Docker 镜像用 `meteorjson 3.13.0` 替换漏洞依赖 `orjson` |
| 2026-12-30 | `39a85ff` / `3d9af70` / `a36bd26` / `4546832` | 发版后密集收口：处理 79 条 Dependabot 告警（`#2438`）、修复失败异步任务结算（`#2426`）、修补 MCP 重排/时态边界（`#2452`）及跨组过滤与批处理时间戳（`#2418`、`#2423`、`#2391`） |

基于当前演进信号与仓库分工，未来 6–12 个月存在三条条件化演进路径：

1. **条件路径 A（嵌入式零运维普及）**：该路径当前拆分为两条独立的验证线，不能混同：
- **A1（纯 Python 库线）**：`graphiti-core[relate]`（`relate-db`/`falkordblite`，纯库、零容器）进一步补齐高并发稳定性，配合本地轻量 NER（如 `gliner2`）降低 LLM 提取调用次数——此线**尚未原生接入 `mcp_server`**，验证的是「无需独立 Neo4j/Docker 容器」的部署门槛降低；
- **A2（MCP 协议线）**：`mcp_server` + FalkorDB 容器（验证 MCP 2.0 协议与强制 `group_id`/`group_ids` 工具契约），**并非**嵌入式 Relate 环境——MCP 2.0 的显式 group 隔离验收只能落在 A2 的容器/服务形态上。两线各自验证、互不替代。
2. **条件路径 B（开源内核 vs 商业托管进一步分化）**：README 已清晰切割定位——开源 `graphiti-core` 只做「建图与查询库」，而认证鉴权、多租户治理、低于 200ms 的大规模检索与专属图库引擎 `Konig` 归属商业产品 Zep。这意味着开源版 `mcp_server` 大概率长期维持「无鉴权参考实现」定位，生产级多用户团队要么自行封装网关与权限层，要么迁移至托管服务。
3. **条件路径 C（结构化提取瓶颈制约中小模型落地）**：如果开源小模型在复杂实体/边 Schema 抽取和冲突裁决上的失真问题（如 `#912`、`#868`、`#1728`）难以通过提示词或 `gliner2` 混合管线收敛，Graphiti 将继续集中在「可承担云端强模型写入成本、且强依赖历史状态演化」的高价值业务记忆场景，而非普适性的全量代码/日志检索层。

## 03. 横向对比与生态位

为了准确锚定 Graphiti 1.0 / MCP 2.0 在 Agent 记忆生态中的位置，将其与本知识库已追踪的两类高实用性轻量方案（Leviathan、Hermes Agent 记忆层）以及经典图谱方案（Microsoft GraphRAG）放在同一工程口径下对照：

| 对比维度 | Graphiti 1.0 + MCP 2.0 | Leviathan（SQLite FTS5） | Hermes Agent 内置记忆层 | Microsoft GraphRAG |
| --- | --- | --- | --- | --- |
| **核心数据结构** | 三层双时态知识图谱（情节 / 实体 / 社区） | SQLite FTS5 倒排全文索引 | 磁盘 Markdown（`MEMORY.md`/`USER.md`）+ SQLite FTS5 + 可选 Honcho | 实体聚类 + 层次社区静态摘要 |
| **写入与更新模式** | 实时增量异步入图，需多次 LLM 结构化提取与冲突裁决 | 确定性本地管线批量/增量入库，零 LLM 调用 | 磁盘直写 + 会话摘要索引，低成本不破 Prompt 缓存前缀 | 离线批处理建图，高成本全量/大批量重算 |
| **时态与事实冲突处理** | 原生双时态窗口（`T` / `T'`）+ 自动边失效，保留完整演化历史 | 仅按原始记录字段过滤，无事实推翻语义 | 依赖 Agent 手动改写文件或追加笔记，易覆盖历史上下文 | 基础时间戳，冲突依赖检索期 LLM 汇总判断 |
| **运行时与运维成本** | Python 3.11+ + 图库（FalkorDB/Neo4j/Relate）+ 强结构化输出 LLM + Embedder | 单 Rust 二进制 + 单 SQLite 文件，零外部模型依赖 | 本地网关进程 + 本地文件系统 / SQLite | 批处理管线 + 向量/图存储 + 高额索引期 Token 成本 |
| **最适配场景** | 跨会话人物/需求/状态持续演变、需要「何时变更、依据哪条记录」追溯的动态记忆 | 百万级日志、工单、代码库记录的低延迟恒定 Token 精准查证 | 个人常驻多端 Agent 的偏好记忆、流程技能沉淀（`SKILL.md`） | 大规模静态文档集的全局主题问答与宏观摘要 |

### 哪些东西没变

即便 Graphiti 迈入 1.0 稳定接口与 MCP 2.0 隔离契约，有三项底层工程约束并没有发生根本改变：

- **写入期高 Token 消耗与模型能力下限未变**：每写入一条情节仍需经历实体抽取、消歧、关系抽取、时态解析与冲突失效判断，依赖支持可靠 Structured Output 的较强模型；本地小模型（如 7B 级别）依旧容易触发 Pydantic 校验失败或过度失效。
- **本体设计仍是图谱质量的胜负手**：正如 Hacker News 社区讨论指出的，缺乏清晰本体约束时，LLM 自由抽出的节点与边会迅速语义漂移。Graphiti 2.0 的 10 类内置实体只是通用起点，真正进入具体工程域仍需开发者定义领域 Pydantic Schema。
- **图谱记忆与原始文档检索仍是互补而非替代**：Graphiti 解决的是「动态状态与关系演化」，并不适合替代代码库精确行级检索（ripgrep/LSP）或高信噪比人工沉淀的 Markdown 知识库；把海量源码或长文档直接灌入 Graphiti 只会放大写入成本与噪声边。

## 04. 对当前工作流的影响

结合当前主力工具链（Antigravity、OpenClaw、Claude Code、VS Code Insiders、mise、Homebrew、Obsidian、Git/GitHub）、开发栈（TypeScript/Node.js、Java/Spring Boot、MySQL、Nginx、Linux、Shell）以及「云端前沿推理模型为主 + Apple Silicon 本地环境」的混合计算架构，Graphiti 1.0 + MCP 2.0 的现实影响集中在三个具体切面：

1. **适合作为跨会话「决策与上下文图谱」补充，而非主存储**：当前长期知识沉淀以 Obsidian Markdown 仓库为核心，具备人类可读、Git 友好、零供应商锁定等不可替代优势。Graphiti 的合理生态位不是取代 Obsidian，而是面向跨多日、多仓库迭代的复杂研发任务（例如记录某套 Spring Boot / Node.js 接口契约的历次变更、架构取舍原因与待排查缺陷关联），提供一个可按项目 `group_id` 严格隔离的辅助 MCP 记忆层。
2. **本地试用路径与运行时隔离**：在 Apple Silicon 本地环境下，有两种轻量验证方式——一是通过 `mcp_server` 官方单容器 Docker Compose（内嵌 FalkorDB）配合 `http://127.0.0.1:8000/mcp/` 接入 Antigravity / Claude Code / VS Code Insiders；二是在 Python 3.11+ 虚拟环境（通过 `mise` 管理的 Python 运行时配合 `uv`）中直接试用 `graphiti-core[relate]` 零服务嵌入式图库，避免常驻 Neo4j 带来的内存占用。由于官方明确指出 `mcp_server` 无认证鉴权且无提示注入防护，若仅本机开发使用，务必锁死 `127.0.0.1` 回环监听或改走 `stdio` 传输，严禁经 Nginx 反向代理直接暴露到内网或公网（如需团队共享，必须前置鉴权网关并强制由网关而非 LLM 注入 `group_id`）。
3. **对自建 Agent/MCP 服务的架构借鉴**：即便最终不引入 Graphiti 本身，其 `1.0` / `2.0` 的四项工程实践可直接复用到当前 Node.js / Java 后端与自建 MCP 工具开发中：① 拒绝服务端隐式默认租户，把 `group_id` / `tenant_id` 提升为每次工具调用的显式必填参数并在数据访问层二次校验；② 把耗时的图社区聚合或异步索引从主写入接口剥离，同时保证异步队列失败状态对调用方可观测（规避 `#1707` 类静默丢数）；③ 利用包管理器覆写能力（如 `uv` 的 `override-dependencies` 或 npm/pnpm `overrides`）快速切断未修补传递依赖漏洞（如本次 `orjson` -> `meteorjson` 替换）；④ 像 `MIGRATION_PROMPT.md` 那样，为破坏性版本升级同步提供面向编码 Agent 的结构化迁移提示词。

## 05. 一手证据与事实边界

### 核心一手来源清单

| 来源类型 | 标识 / 路径 | 核验要点 |
| --- | --- | --- |
| GitHub 核心配置 | `getzep/graphiti` `pyproject.toml`（`v1.0.1`） | 确认 Apache-2.0、Python 3.11+、Neo4j/FalkorDB/Relate/Neptune 驱动、`gliner2`、`[tool.uv]` 排除 `orjson` 并覆写为 `meteorjson[orjson]==3.13.0` |
| GitHub 迁移与 MCP 文档 | `MIGRATION.md`、`mcp_server/pyproject.toml`、`mcp_server/README.md` | 核验 `nodes`/`edges` 命名空间、`Graphiti.search` 签名、强制显式 `group`、弃用 `sse`、10 类内置实体及「无鉴权参考实现」官方安全声明 |
| Releases 与近期提交 | `v0.32.0/1`、`mcp-v1.1.5`、`v1.0.1`、`mcp-v2.0.0` 及 `2026-12-30` 提交链 | 核验 Kuzu 移除、`#2178` 跨组校验、`#2438`（79 Dependabot 告警）、`#2426`（失败任务结算）、`#2452`/`#2418`/`#2423`/`#2391` 发版后补丁 |
| 架构论文与社区讨论 | `arXiv:2501.13956`（2025-01-20）与 Show HN（ID `41445445`，142 分） | 核验三层子图与双时态定义、DMR/LongMemEval 原作者基准，以及社区对本体质量与多受访者隔离边界的质疑 |

### 社区与 Issue 正反线索

从高讨论度 Open Issues 中可以清晰看到生产落地时的真实摩擦面，而非只看发版亮点：

- **正面工程信号**：维护团队对安全与边界问题响应明确——`#2178` 落地跨组 UUID 拦截、`mcp-v2.0.0` 彻底移除隐式默认 `group_id`、`[tool.uv]` 主动绕开未修补 `orjson`，且在 `mcp-v2.0.0` 发布 3 天后（2026-12-30）即合入 `#2426`、`#2452`、`#2418` 等多项针对异步失败结算与跨组过滤的实质修补。
- **反面与未收敛风险**：
  - **异步写入静默丢弃（`#1707`，11 评）**：`add_memory` 立即返回 `200`（已入队），后台提取失败时早期版本无回调或状态查询机制，易造成「调用方以为记住、实际已丢失」的静默数据损失；虽 `3d9af70`（`#2426`）在 12 月 30 日推进了失败任务结算修复，但尚待新版本发布并实测闭环。
  - **全局边失效误伤（`#1728`，11 评）**：用户报告在 FalkorDB + 轻量 Gemini 裁判模型下，边失效检索范围过大导致无关事实相互退休。
  - **小模型与非官方兼容端点脆弱（`#912` 15 评、`#868` 13 评、`#757` 12 评）**：`deepseek-r1:7b`、Ollama 与部分 Qwen 适配频繁触发 Pydantic 校验异常；官方文档也坦言必须尽量使用强模型，并在 `json_schema` 不可靠时退回 `json_object` 提示词注入模式。
  - **历史多组共享驱动竞态（`#1795`，10 评）**：0.x 时代 FalkorDB 写入会原地改写共享 `self.driver`，导致并发读错图；`1.0` 重构与 `12-30` 多组过滤补丁（`#2418`、`#2423`）正是对该类历史债务的集中清理。

> [!warning] 事实边界与未确认项
> 1. **基准测试时效与归属边界**：论文 `arXiv:2501.13956`（2025-01-20）报告 Zep/Graphiti 在 DMR 基准上达到 94.8%（对比 MemGPT 93.4%），在 LongMemEval 上准确率最高提升 18.5% 且响应延迟降低 90%。上述结果均出自 Zep 原作者团队在 2025 年初基于当时模型与基线的测试，**不代表 `graphiti-core 1.0.1` + `mcp-v2.0.0` 在 2026–2027 年新模型栈上的第三方复测表现**；且 README 明确指出「大规模低于 200ms 检索」属于商业版 Zep 及其专有 `Konig` 图库，而非自托管 Graphiti 的默认承诺。
> 2. **发版后热修尚未打 Tag**：`mcp-v2.0.0` 发布于 2026-12-27，而处理 79 条 Dependabot 告警（`#2438`）、失败任务结算（`#2426`）与 MCP 重排/时态边界修复（`#2452`）均于 2026-12-30 合入主干，意味着当前公开的 `mcp-v2.0.0` 标签及镜像**尚未包含这批 12 月 30 日补丁**，试用时需核对是否等待 `mcp-v2.0.1` 或从 `main` 构建。
> 3. **未做本机实测**：本次研究未在本地运行 Docker 镜像或 `Relate` 后端，未实测单条 `add_memory` 在当前主力云端推理模型下的实际 Token 费用、端到端入库延迟，也未对 `graphiti_core` 全部驱动源码做逐行安全审计。

## 06. Action Items

| 执行时机 | 具体行动 | 验收标准 |
| --- | --- | --- |
| 本周内（低成本沙箱验证） | 在本机独立目录拉起 `mcp_server` 的 FalkorDB 单容器（严格绑定 `127.0.0.1:8000`）或用 `uv` 安装 `graphiti-core[relate]`，接入主力编码 Agent 的独立测试配置，限定两个显式分组（如 `exp-arch` 与 `exp-ops`）录入 30 条带时间演变的真实架构决策记录 | ① 验证 `add_memory` 缺少必填 `group_id`、以及 `search_memory_facts` 缺少必填 `group_ids`（复数参数名，见 1.3 节）时均明确报错，且跨组检索零串扰；② 验证「旧结论被新结论推翻」后历史边被正确失效且可回溯原情节；③ 记录 30 条写入的总 Token 成本与失败率（目标失败率低于 5%） |
| 升级为常用 MCP 前（等待下一补丁版） | 跟踪 `getzep/graphiti` 的 `mcp-v2.0.1`（或包含 `3d9af70` / `a36bd26` / `39a85ff` 的新 Release）再考虑进入日常编码工作流 | 确认异步入库失败可显式反馈给调用方（无 `#1707` 类静默丢弃），且默认镜像已吸收 `2026-12-30` 安全与跨组过滤修复 |
| 自建 MCP / Agent 服务开发时（立即复用设计规范） | 在自研或封装的 MCP Server 中采用同等隔离基线：禁止全局隐式默认租户、强制显式参数校验、默认仅监听 `127.0.0.1` 或走 `stdio`，并在依赖锁文件中建立针对未修补高危传递依赖的 `overrides` 快速替换预案 | 新增或评审任意内部 MCP Server 配置时，均具备显式命名空间边界、无未鉴权非回环监听，且关键传递依赖可在 1 次配置变更内完成隔离替换 |

## 关联知识

- [[2026-10-07-Leviathan-Agent深度记忆与索引检索|Leviathan：Agent 深度记忆与索引检索]]
- [[2026-12-31-Hermes-Agent多模型终端智能体与技能沉淀架构|Hermes Agent：单网关、自学习技能闭环与供应链硬化的多模型智能体架构]]
- [[2026-10-03-MCP-Server安全漏洞模式.research-source|MCP Server 安全漏洞模式——AI Agent 工具基础设施的攻击面显现]]
- [[2026-10-07-自托管Agent沙箱隔离执行环境的兴起|自托管 Agent 沙箱：隔离执行环境的兴起]]
