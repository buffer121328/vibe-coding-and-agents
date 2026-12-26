# 第十二章：MCP 协议原理与 FastMCP 服务搭建

> 第九章把 Agent 接上了模型，第十章把复杂流程画成了图，第十一章把知识接进了检索链。本章再补上一条重要的能力通道：把普通 Python 函数、数据、提示词和交互界面接成 MCP 服务，让桌面客户端、远程服务和 LLM 都能用同一套接口调用它。

本章以 [FastMCP 官方文档](https://gofastmcp.com/)、[MCP 官方规范](https://modelcontextprotocol.io/specification/2026-07-28) 和 [PyPI](https://pypi.org/project/fastmcp/) 为准。2026-11-07 核对时，FastMCP 最新稳定版是 `4.1.6`，MCP 最新正式规范是 `2026-07-28`；中文页面和旧教程只作为辅助阅读。正文先解释协议、传输和框架的分工，再给出代码与官方链接。具体版本和 API 细节，仍以你本地的 `fastmcp version` 输出为准。

## 开始前：需要会什么，哪些内容可以先跳过

本章有一小组前置知识。不要求先学完所有 Web 开发，但要能读懂下面几样东西：

| 前置知识 | 最低要求 | 不熟悉时从哪里补 |
| :--- | :--- | :--- |
| Python 函数与类型提示 | 能读参数、返回值、导入、装饰器和主入口 | [Python 官方教程](https://docs.python.org/3/tutorial/)与 [typing](https://docs.python.org/3/library/typing.html) |
| 异步与上下文管理 | 知道 `await` 是等待，`async with` 会进入和退出资源上下文 | [asyncio 官方说明](https://docs.python.org/3/library/asyncio.html)；本章 12.2 逐行解释 |
| JSON 与 HTTP | 能读键值对象，区分请求体、响应、URL 和请求头 | [JSON 格式](https://www.json.org/json-en.html)与[原理 2、3](原理篇/README.md) |
| 命令行与环境 | 会进入目录、安装依赖、启动和停止进程，区分两个终端 | [uv 官方入门](https://docs.astral.sh/uv/getting-started/)与本章快速启动 |

这四项里，只有第一项是绕不过去的——工具本质上就是带类型提示的 Python 函数。异步在 12.2 会用到，但那一节会把每一行拆开讲；JSON 和 HTTP 则是读懂协议报文的前提，原理篇 2、3 会补齐。如果你现在只会写同步 Python，可以从 12.1 开始，遇到异步时再回来。

主示例环境要求 Python 3.10+；天气综合作业使用的上游代码要求 **Python 3.12+**，它有独立的依赖环境。最小服务和离线验收不需要模型 API Key；天气真实查询需要能访问 Open-Meteo；Agent 接入才需要模型配置。

**先完成基础必修，再按需求选进阶内容。** Apps、完整 OAuth 身份平台、后台任务、Redis、源码追踪和多框架集成无需一次学完。前置概念不熟时，可先运行下面的最小服务，再带着实际输出回读原理。

## 阅读顺序：先拆开协议，再用框架搭服务

本章分为 [MCP 原理篇](原理篇/README.md) 与 **12.1～12.15 的 FastMCP 实操篇**。原理篇沿用同一个 `greet(name)` 示例，依次讲架构、报文、传输和框架实现；实操篇继续负责组件用法、部署与集成。12.4～12.15 均配有学习目标、最小实验、预期结果、分档练习、答案要点和可核对的验收要求。

阅读顺序上有个建议：先把协议这一层弄明白，再用框架去搭服务。协议篇回答的是"请求怎么发、响应怎么回、能力怎么被发现"，框架篇回答的是"这些在代码里怎么写"。顺序反过来也能读，但遇到"为什么这里要这样声明"时会缺一个参照。

- **基础必修**：原理 1～3 → 12.1 → 12.2 的客户端部分 → 12.3 的版本与排错 → 12.4 的三类组件与输入合同 → 12.13 的检查和测试 → 天气项目 → [综合作业阶段 A](综合作业_天气服务.md)。原理 4 先读登记、校验和结果转换，完整源码追踪可后读。
- **工程进阶**：12.5、12.7、12.8、12.10、12.14、12.15 → [综合作业阶段 B](综合作业_天气服务.md)。重点是资源清理、错误、身份、实际传输和部署验证。
- **按需扩展**：12.6 的组合、12.9 的后台任务和存储、12.11～12.12 的 Apps，以及 OpenAPI 和各类身份平台集成。对应实验验证自己的需求，不要求全部实现。
- **已经能跑通服务**：直接从 [协议报文](原理篇/02_协议报文与调用生命周期.md) 和 [FastMCP 实现](原理篇/04_FastMCP实现与工程边界.md) 开始，把调用链与现有代码对照。
- **正在排查连接或重复执行**：先读 [底层传输与状态机制](原理篇/03_底层传输与状态机制.md)，再看 12.9、12.10 和 12.13。

### 先记住 2026-07-28 规范的四个变化

把旧教程想成旧版规范：接口形状还在，但状态管理的规则已经换了。新项目按下面四条理解，遇到旧客户端再开启兼容模式：

| 变化 | 说人话 | 写代码时怎么做 |
| :--- | :--- | :--- |
| HTTP 协议无会话 | 每个请求都是独立的，服务器不用记住你连的是哪台机器 | 跨请求数据放进数据库、Redis 或显式句柄，不放进协议连接内存 |
| `initialize` 不再是必经握手 | 新客户端先探测 `server/discover`；旧服务仍可走握手 | FastMCP 用 `mode="auto"`，只有兼容旧服务时才固定 `mode="legacy"` |
| Tasks 成为官方扩展 | 长任务拿到任务号，之后再查进度和结果 | 安装 `fastmcp[tasks]` 并注册 `TasksExtension` |
| Roots、Sampling、Logging 进入弃用期 | 旧功能暂时还能用，但新代码别把它们当唯一方案 | 优先使用工具参数、输入回合和普通日志；升级前查官方迁移说明 |

规范的逐项变更见 [官方变更记录](https://modelcontextprotocol.io/specification/draft/changelog) 和 [2026-07-28 发布说明](https://blog.modelcontextprotocol.io/posts/2026-07-28/)。

## 先把 FastMCP 的几个角色分清

MCP 定义了一组角色和两种传输方式。把它们对照着看，后面每一节讲的东西都能挂到这张表上：

| MCP / FastMCP 里的概念 | 具体是什么 | 这一章怎么理解 |
| :--- | :--- | :--- |
| **Tool（工具）** | 可调用的操作 | 一个带名字、参数和返回值的 Python 函数 |
| **Server（服务端）** | 暴露能力的一方 | 集中登记工具，并按 MCP 协议提供它们 |
| **Host（宿主）** | 使用方应用 | 管理模型、对话、权限与多个客户端 |
| **Client（客户端）** | 发起调用的一方 | 发现能力、发送协议请求、接收结果 |
| **stdio** | 一种传输方式 | 适合同一台机器上的本地连接 |
| **HTTP** | 另一种传输方式 | 适合跨进程、跨机器或远程访问 |
| **Apps / Prefab UI** | 可视化输出能力 | 让工具返回表格、卡片、表单等可视界面 |
| **Prefect Horizon** | 托管平台 | 负责托管、认证、权限和观测 |

FastMCP 的价值不在于把 Python 改成另一门语言，而在于自动完成协议层的登记、参数校验、工具描述和连接生命周期。你主要写业务函数，客户端主要看到可调用的工具。

## 版本基线：把最新版本和随书代码分开

FastMCP 4 已于 2026-08-31 正式发布。2026-11-07，PyPI 最新稳定版为 `4.1.6`（2026-11-03 发布）。本章随书代码和锁文件也固定在 `4.1.6`，原理、示例和测试按这套依赖核对。后续升级时，先更新锁文件，再运行本章的回归检查。

本轮复核在本地 `4.1.6` 环境中逐条验证了本章的 import 和关键调用，并修正了会直接报错的旧写法：`Message` 导入路径、代理入口（`MCPProxyProvider` → `create_proxy` + `mount`）、Apps Provider 导入路径、Pydantic AI 集成（`FastMCPToolset` → `MCPToolset`），以及 `mount()` 链式 `add_transform`、`exclude_args`/`enabled` 等已移除接口。

### 2026-11-07 更新：FastMCP 4 的几个重点

FastMCP 4 的重点不只是版本号变化。官方发布说明把几个边界说得更清楚：

- 新协议按请求协商，协议层不再依赖固定会话；需要跨请求保存的数据，放到 `UserSession`、`SessionId` 或外部存储中。
- 长任务属于 `io.modelcontextprotocol/tasks` 扩展。服务端注册任务扩展，客户端可以轮询任务状态，也可以显式取得任务句柄。
- `ClientGroup` 可以把多个服务端接到一个客户端目录里，同时保留每个成员自己的协议协商和连接。
- 交互式工具、认证扩展、缓存提示和请求头路由都已经进入官方能力范围；是否使用，仍要看宿主和部署环境是否支持。

这些能力改变的是服务边界和运行方式，不会替你完成业务幂等、权限设计、数据隔离或沙箱。版本升级时，先看 [FastMCP 4 GA 说明](https://blog.gofastmcp.com/3mufbh2vcv22o)，再用本章的 stdio、HTTP、Client、Apps 和测试清单做回归。

安装完成后始终运行：

```bash
fastmcp version
```

如果用本章的 `uv` 环境，则运行：

```bash
uv run fastmcp version
```

只以命令输出判断实际安装结果。FastMCP 的版本和 MCP 协议版本是两件事，输出中的两行不要混为一谈。

## 本章路线图

| 小节 | 文档 | 解决的问题 | 配套代码 |
| :--- | :--- | :--- | :--- |
| **原理 1** | [MCP 定位与架构](原理篇/01_MCP定位与架构.md) | 为什么已有 API 还需要 MCP；Host、Client、Server、模型工具调用与协议分层 | 对照 `greet` 示例 |
| **原理 2** | [协议报文与调用生命周期](原理篇/02_协议报文与调用生命周期.md) | JSON-RPC、能力声明、目录发现、调用合同、错误与多回合输入；新旧协议区别 | 完整教学报文 |
| **原理 3** | [底层传输与状态机制](原理篇/03_底层传输与状态机制.md) | stdio 管道、HTTP 请求头、SSE 分帧、状态分层、取消与防重复执行 | 原始 HTTP 调用 |
| **原理 4** | [FastMCP 实现与工程边界](原理篇/04_FastMCP实现与工程边界.md) | 装饰器登记、Schema 生成、协议分发、参数校验、执行与结果转换；源码入口和责任边界 | 复用 [`s01_my_server.py`](code/s01_my_server.py) |
| **12.1** | [从 Python 函数到 MCP 服务端](01_快速开始_从函数到MCP服务.md) | 如何创建服务端、注册工具、选择 stdio/HTTP，并理解 CLI 与 `__main__` 的差别 | [`s01_my_server.py`](code/s01_my_server.py) |
| **12.2** | [客户端调用与可视化工具](02_客户端调用与可视化工具.md) | 如何用异步客户端调用 HTTP 服务，以及如何让工具返回 Prefab UI | [`s02_my_client.py`](code/s02_my_client.py)、[`s03_app_server.py`](code/s03_app_server.py) |
| **12.3** | [部署、版本与常见坑](03_部署版本与常见坑.md) | 如何部署到 Horizon、校验版本、固定依赖，并排查最常见的连接问题 | [`pyproject.toml`](code/pyproject.toml) |
| **12.4** | [服务端组件：Tools、Resources、Prompts](04_服务端组件_工具资源提示.md) | 设计工具、资源、提示词和 Schema，以及参数补全 | [`s04_server_components.py`](code/s04_server_components.py) |
| **12.5** | [Context、依赖注入与生命周期](05_Context_生命周期_依赖注入.md) | 日志、进度、征询、采样和资源释放 | [`s05_advanced_server.py`](code/s05_advanced_server.py) |
| **12.6** | [组合、Providers、Transforms 与可见性](06_组合转换_Providers_可见性.md) | 拆分服务、代理远端服务和版本过滤 | [`s05_advanced_server.py`](code/s05_advanced_server.py) |
| **12.7** | [中间件、扩展、日志、进度、分页与存储](07_中间件_日志_进度_分页_存储.md) | 横切能力、协议扩展、缓存、限流和持久化 | [`s05_advanced_server.py`](code/s05_advanced_server.py) |
| **12.8** | [认证、授权与 OAuth](08_认证_授权_OAuth.md) | Bearer、JWT、scope、角色、OAuth、CIMD 和机器对机器认证 | [`s06_auth_server.py`](code/s06_auth_server.py) |
| **12.9** | [后台任务、状态、存储与版本](09_后台任务_版本_状态.md) | Tasks 扩展、Docket、Session State 和 API 版本 | [`s07_task_server.py`](code/s07_task_server.py) |
| **12.10** | [客户端、传输与高级交互](10_客户端_传输_高级交互.md) | 协议协商、响应缓存、ClientGroup、回调、Roots 和通知 | [`s08_advanced_client.py`](code/s08_advanced_client.py) |
| **12.11** | [Apps：交互式 UI](11_Apps_交互式UI.md) | 表格、图表、表单、审批和文件上传 | [`s03_app_server.py`](code/s03_app_server.py) |
| **12.12** | [Apps：生成式 UI 与自定义 HTML](12_Apps_生成式UI_HTML.md) | 沙箱、CSP、ui:// 资源和 ext-apps | [`s03_app_server.py`](code/s03_app_server.py) |
| **12.13** | [CLI、检查、测试与配置](13_CLI_检查_测试_配置.md) | run、inspect、install、call、Inspector、pytest 和工具指纹 | [fastmcp.json](code/fastmcp.json) |
| **12.14** | [部署、监控、沙箱与 Horizon](14_部署_监控_沙箱_Horizon.md) | HTTP、ASGI、OpenTelemetry 和托管部署 | [fastmcp.json](code/fastmcp.json) |
| **12.15** | [集成、升级与选型](15_集成与升级路径.md) | FastAPI、OpenAPI、生产适用性、Python/TypeScript、实现层级选型和 3→4 升级 | [`s09_openapi_server.py`](code/s09_openapi_server.py) |
| **综合作业** | [独立完成天气服务](综合作业_天气服务.md) | 分基础与工程两阶段，验收预报、非法参数、上游故障与 HTTP 权限 | `assignment_server.py`、`check_assignment.py` |
| **附录** | [FastMCP 全站文档索引](99_全站文档索引.md) | 189 个中文页面、Python API 参考和 9 个尚未翻译的现行页面 | 全站链接 |
| **附录** | [FastMCP 全站原文快照](https://gofastmcp.com/llms-full.txt) | 官方 llms-full.txt，完整 Markdown 与代码，约 2.8 MB | 官方下载 |

### 各节之间的依赖

后面的小节不是互相独立的，有几处存在前后依赖，顺序读反容易卡住：

- **12.5 依赖 12.4**：Context、日志和进度都在服务端组件之上工作，得先知道工具是怎么登记的。
- **12.7 依赖 12.6**：中间件和协议扩展作用于组合出来的服务，组件还没拆分时，中间件的作用域无从谈起。
- **12.9 依赖 12.8**：后台任务和跨请求状态都涉及身份隔离，没有认证边界就没法谈状态归属。
- **12.11、12.12 依赖 12.4**：Apps 返回的是工具结果的可视化形式，工具契约没定下来就没法设计卡片。
- **12.15 依赖前面的全部**：选型那节要把组件、传输、部署和协议边界放在一起比较，它是对前面内容的收口。

反过来，12.2、12.3、12.10、12.13、12.14 各自独立，可以按需跳读。如果你只关心客户端怎么用，先看 12.2；如果只关心怎么部署上线，先看 12.3 和 12.14。

## 一张图看懂整条链路

```mermaid
flowchart LR
  subgraph Build ["编写与注册"]
    A["普通 Python 函数"] --> B["@mcp.tool 装饰器"]
    B --> C["FastMCP 服务端"]
  end
  subgraph Transport ["连接方式"]
    C --> D["stdio（本机进程）"]
    C --> E["HTTP /mcp（远程连接）"]
  end
  subgraph Consumer ["使用方"]
    D --> F["本地 MCP 宿主"]
    E --> G["FastMCP Client"]
    E --> H["支持 MCP 的 LLM 客户端"]
  end
  C --> I["app=True + PrefabApp"]
  I --> J["对话中的卡片 / 表格 / 表单"]
```

图中只有一个业务函数，但它可以通过不同传输方式被不同消费者调用。传输层变了，工具的业务逻辑不用跟着重写。

这张图里最容易被忽略的是"编写与注册"和"连接方式"之间的分界。装饰器 `@mcp.tool` 只做一件事：把函数登记进服务端的组件表，同时根据函数签名生成工具描述。这张表在服务启动时就已经固定下来，客户端拿到的工具清单就是从它生成的。换句话说，客户端看到的"有哪些工具、每个工具要什么参数"，在连接建立的那一刻就已经确定了，与之后用什么传输方式无关。

再往右看，`stdio` 和 `HTTP` 两条分支的差别只在消息怎么送。stdio 是父进程和子进程之间的管道，客户端启动服务端子进程，然后直接读写它的输入输出；HTTP 是网络请求，客户端向一个 URL 发请求。两者承载的是同一套协议消息，服务端不需要为它们写两套业务代码，区别只在于谁来管理连接。

最后那条通向"对话中的卡片/表格/表单"的分支容易和前两条混淆。Apps 不改变工具的输入输出契约——`current_weather(city)` 依然是 `current_weather(city)`。它改变的是结果在界面上怎么呈现：客户端拿到的不只是一段文本，而是一个可以被渲染成表格或表单的结构。这一点在 12.11 和 12.12 会详细展开。

## 快速启动

本章代码不需要 API Key，只需要 Python 3.10+ 和 FastMCP。推荐使用 `uv`：

```bash
cd 12_FastMCP搭建MCP服务/code
uv sync
uv run fastmcp version
```

没有 `uv` 时，也可以使用 pip：

```bash
python -m venv .venv
source .venv/bin/activate       # Windows PowerShell：.venv\Scripts\Activate.ps1
python -m pip install "fastmcp==4.1.6"
fastmcp version
```

启动 HTTP 服务：

```bash
uv run fastmcp run s01_my_server.py:mcp --transport http --port 8000
```

另开终端调用：

```bash
cd 12_FastMCP搭建MCP服务/code
uv run python s02_my_client.py
```

预览可视化工具：

```bash
uv sync --extra apps
uv run fastmcp dev apps s03_app_server.py
```

### 跑不起来时先看这几条

上面四步是本章的最小闭环，失败基本都落在几个固定位置：

- **`fastmcp version` 报命令不存在**：依赖没装或没进虚拟环境。`uv` 方式先执行 `uv sync`；pip 方式确认已经 `source .venv/bin/activate`。
- **启动后终端没有输出**：stdio 服务正在等待客户端连接，这是正常状态，不是卡死。用 `fastmcp list` 或 12.2 的客户端去连它。
- **客户端连不上 HTTP**：先核对三处——服务是否真的启动、端口是不是 8000、URL 结尾有没有 `/mcp`。少一个斜杠是最常见的错误。
- **改了代码但行为没变**：旧进程还在占用端口。先停掉旧进程，确认端口释放后再启动。

更详细的排查表见 [12.3 部署、版本与常见坑](03_部署版本与常见坑.md)。

## 代码文件索引

| 文件 | 你会看到什么 |
| :--- | :--- |
| [code/s01_my_server.py](code/s01_my_server.py) | FastMCP 实例、mcp.tool、默认 stdio 启动 |
| [code/s02_my_client.py](code/s02_my_client.py) | Client、async with 生命周期、call_tool |
| [code/s03_app_server.py](code/s03_app_server.py) | app=True、PrefabApp、Column / Row / Badge |
| [code/s04_server_components.py](code/s04_server_components.py) | Tools、Resources、Prompts 和 Context |
| [code/s05_advanced_server.py](code/s05_advanced_server.py) | lifespan、mount、Namespace、中间件和健康检查 |
| [code/s06_auth_server.py](code/s06_auth_server.py) | JWTVerifier、scope 和 AuthMiddleware |
| [code/s07_task_server.py](code/s07_task_server.py) | TasksExtension、TaskConfig、异步任务和进度 |
| [code/s08_advanced_client.py](code/s08_advanced_client.py) | Client、回调、目录发现和调用 |
| [code/s09_openapi_server.py](code/s09_openapi_server.py) | OpenAPI 到 MCP 的桥接 |
| [code/fastmcp.json](code/fastmcp.json) | 声明式入口点与依赖 |
| [code/pyproject.toml](code/pyproject.toml) | FastMCP 4.1.6 基线和可选 extra |
| [code/README.md](code/README.md) | 每个文件的运行命令和注意事项 |

## 学完本章的验收清单

下面这些条目不是"读过了"的记录，而是"能做到了"的证明。每一条都对应一个可以实际执行、可以看见输出的动作——验收时请拿出具体的运行结果，而不是凭印象打勾。

判断是否通过有个统一标准：**能不能在没有源码的情况下，向别人解释清楚这一条为什么成立**。如果答案需要翻代码才能拼出来，那说明还没有真的掌握。

### 基础必修：能独立完成一次真实业务调用

- [ ] 能说明 MCP、模型工具调用、业务 API、SDK 与 FastMCP 的分工，画出完整调用链。
- [ ] 能读懂 `tools/list` 和 `tools/call`，区分 JSON-RPC `id`、协议错误与业务错误。
- [ ] 能说明新协议的逐请求信息和旧协议握手的区别，不混用两代报文。
- [ ] 能解释 stdio 与 HTTP 如何传消息，并说明 SSE 事件和模型文字流的区别。
- [ ] 能登记有明确类型、约束和说明的工具，区分 Tool、Resource、Prompt。
- [ ] 能用目录发现和 Client 调用工具，解释启动方式、上下文管理及返回结果。
- [ ] 能区分协议无状态、业务状态和业务幂等，请求编号不能替代防重复机制。
- [ ] 能核对并固定版本，用 inspect 和测试验证正常与非法输入。
- [ ] 能完成天气综合作业阶段 A，提交业务调用与故障验证的实际证据。

### 工程进阶：完成身份、传输与运行验证

- [ ] 能完成天气综合作业阶段 B，证明无身份、无权限和有权限三种 HTTP 行为正确。
- [ ] 能说明内存、ASGI 应用内 HTTP、真实 stdio/HTTP 和目标宿主各自验证的范围。
- [ ] 能验证资源清理、上游故障、健康检查及日志，并列明尚未配置的生产能力。
- [ ] 能解释 FastMCP 的生产责任边界，比较框架、官方 SDK 与从零实现协议。

### 按需能力：选到哪项，再验收到哪项

以下条目不是基础毕业要求。读者或授课者先选择需要的能力，再完成相应实验和检查：

- [ ] 能沿源码找到工具登记、Schema 生成、协议分发、参数校验与结果转换的位置。
- [ ] 能区分 Tool、Resource、Resource Template、Prompt、Image、Audio 和 `ToolResult`。
- [ ] 能用 `@mcp.completion` 为提示词参数和资源模板参数提供补全候选。
- [ ] 能用 `Context` 发送日志和进度，并在现代协议下用守卫模式完成征询、借用调用方模型或获取 Roots。
- [ ] 能解释 FastMCP 4 为什么移除 `ctx.sample()` / `ctx.list_roots()`，以及现代协议下征询、采样和 Roots 的替代写法。
- [ ] 能用 lifespan 和依赖注入管理数据库、HTTP 客户端等共享资源。
- [ ] 能用 mount、Provider、Transform、Namespace 和版本过滤组合多个服务。
- [ ] 能解释 middleware 的执行顺序，并用 ServerExtension 为协议能力做插件，说清两者的分工。
- [ ] 能在 HTTP 服务上配置 Bearer/JWT、scope、角色、OAuth/OIDC、代理或多身份源。
- [ ] 能用 Client Credentials 或 Private Key JWT 完成无浏览器的机器对机器认证。
- [ ] 能判断工具该同步返回，还是交给 Tasks 扩展、Docket 和 Redis 后台执行，并注册好 TasksExtension。
- [ ] 能用 `UserSession` 或 `SessionId` 跨请求保存状态，并说清未认证会话的隔离边界。
- [ ] 能用 `Client` 通过 stdio、HTTP、SSE 或 Streamable HTTP 连接服务，并处理回调、Roots 和通知。
- [ ] 能解释 `mode="auto"` / `"legacy"` 的协议协商差异，并用 `cache=True` 或 `CacheConfig` 缓存目录。
- [ ] 能用 ClientGroup 同时连接多个服务端，并让每个成员保持自己的协议时代。
- [ ] 能用 Apps 返回卡片、表格、图表、表单、审批、文件上传和生成式 UI。
- [ ] 能说明 `app=True` 改变的是结果的展示方式，不是工具的输入输出契约。
- [ ] 能用 `fastmcp inspect`、`list`、`call`、`dev`、`install` 和 `generate-cli` 检查或发布服务。
- [ ] 能用 `tool.key` 和 `to_mcp_tool()` 生成工具指纹，并在 CI 里检测 Schema 漂移。
- [ ] 能为 HTTP/ASGI 部署补上健康检查、OpenTelemetry、沙箱、CSP 和密钥管理。
- [ ] 能解释 FastAPI、OpenAPI、MCP JSON、Host、LLM API 和 FastMCP 之间的边界。
- [ ] 能列出 FastMCP 3→4 的至少五个断裂点（移除方法、httpx2、camelCase、Tasks 扩展、协议时代），并按官方清单完成升级验证。
- [ ] 能把服务入口 `s01_my_server.py:mcp` 填入托管平台的部署配置。

验收时提交"代码或配置 + 操作输入 + 实际结果 + 解释"，不要只勾选"看过"。综合作业的阶段要求、参考答案和评分标准见[作业说明](综合作业_天气服务.md)。

这三样东西缺一不可。只有代码没有输入和结果，说明你没有真正运行过；只有结果没有解释，说明你还不知道它意味着什么；只有解释没有代码，说明这个解释还没落到可复现的操作上。

"实际结果"这一项尤其要写原始输出，不要写成"运行成功"。成功时把关键输出截出来，失败时把完整报错贴上——报错信息本身就是证据，能省掉大量来回确认。

## 权威参考

- [FastMCP 中文快速开始](https://gofastmcp.com/getting-started/quickstart)
- [FastMCP 官方 Quickstart](https://gofastmcp.com/getting-started/quickstart)
- [FastMCP 官方安装说明](https://gofastmcp.com/getting-started/installation)
- [FastMCP 官方客户端文档](https://gofastmcp.com/clients/client)
- [FastMCP Apps 概览](https://gofastmcp.com/apps/overview)
- [Prefect Horizon 部署指南](https://gofastmcp.com/deployment/prefect-horizon)
- [MCP 2026-07-28 正式规范](https://modelcontextprotocol.io/specification/2026-07-28)
- [MCP 规范变更记录](https://modelcontextprotocol.io/specification/draft/changelog)
- [MCP 2026-07-28 发布说明](https://blog.modelcontextprotocol.io/posts/2026-07-28/)
- [FastMCP 4.1.6 on PyPI](https://pypi.org/project/fastmcp/4.1.6/)
- [FastMCP 4 GA 说明](https://blog.gofastmcp.com/3mufbh2vcv22o)
- [Model Context Protocol 官方站点](https://modelcontextprotocol.io/)

**下一步：** 从 [MCP 原理篇](原理篇/README.md) 建立完整调用链，再读 [12.1 从 Python 函数到 MCP 服务端](01_快速开始_从函数到MCP服务.md)，打开 `code/s01_my_server.py` 对照运行。

## 两个可运行实战项目

本章还附带两个从开源仓库整理的项目；各自上游地址与复制范围见下方来源说明：

| 项目 | 适合谁 | 重点 |
| :--- | :--- | :--- |
| [天气查询](code/实战项目/01_天气查询/README.md) | 想把真实 API 接给 Agent 的读者 | Open-Meteo、MCP Client、LangChain Agent |
| [Sysinternals 系统诊断](code/实战项目/02_Sysinternals系统诊断/README.md) | 想让 Agent 编排多个系统工具的读者 | 26 个 FastMCP 工具、Windows 排障、Agent 动态工具适配 |

两个项目的难度和依赖不同，可以按需要选。天气项目是跨平台的，依赖 Open-Meteo 这个公开接口，不需要 API Key，任何系统上都能跑完整流程，适合先把"真实外部数据 + MCP 工具 + Agent 调用"这条链路走通一遍。Sysinternals 项目只能在 Windows 上真实执行，而且会下载 Sysinternals 二进制；如果只是读代码理解 Agent 如何在较大的工具集里做选择，读它的 `agent_tools.py` 也有价值。

建议先做天气项目。它虽然简单，但已经包含了本章的大部分关键点：工具登记、类型约束、真实外部调用、Client 发现目录、LangChain Agent 接入。做完之后再看 Sysinternals，注意力可以集中在"工具变多之后 Agent 怎么选"这个新问题上。

完成天气基础 demo 后，继续[综合作业](综合作业_天气服务.md)：先增加预报和失败处理，再在 HTTP 上验证身份与权限。

源码来源和许可证见[项目来源与许可证](code/实战项目/项目来源与许可证.md)。
