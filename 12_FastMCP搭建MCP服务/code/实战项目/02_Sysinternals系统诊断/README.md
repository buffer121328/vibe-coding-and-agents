# 进阶项目：让 Agent 做 Windows 系统排障

这个项目给 Agent 提供了一套 Windows 系统诊断工具：可以查看进程、网络连接、打开的文件、加载的 DLL、启动项、CPU、磁盘和系统信息。上游按 12 个工具套件组织，实际 MCP 工具目录会展开为 26 个可调用工具，Agent 先理解排障目标，再挑合适的工具组合。

源码来自 [sandraschi/sysinternals-mcp](https://github.com/sandraschi/sysinternals-mcp)，保留上游 MIT 许可证和 [上游 README](README.upstream.md)。本项目新增 `agent_tools.py`、`agent_demo.py`、`check_tools.py` 和本教程。

## 1. 工具清单

| 工具套件 | 作用 | 常见排障问题 |
| --- | --- | --- |
| `autorunsc` | 查看开机自动启动项 | 是否有可疑持久化程序 |
| `handle64` | 查看哪个程序占着文件或句柄 | 文件为什么删不掉 |
| `pslist` | 列出正在运行的进程 | 哪些进程占 CPU 或内存 |
| `listdlls` | 查看进程加载了哪些 DLL | 进程是否加载异常模块 |
| `tcpvcon` | 查看 TCP/UDP 连接和所属进程 | 哪个程序在连接外部地址 |
| `sigcheck` | 查询文件签名和版本 | 文件是否由可信发布者签名 |
| `accesschk` | 查询文件、服务、注册表权限 | 权限是否过宽 |
| `psloggedon` | 查看登录过的用户 | 当前机器有哪些登录用户 |
| `psfile` | 查看远程打开的文件 | 哪些远程会话占用文件 |
| `coreinfo` | 查看 CPU 拓扑和特性 | 机器支持哪些 CPU 特性 |
| `du` | 统计目录占用空间 | 哪个目录吃满磁盘 |
| `psinfo` | 查看系统版本、补丁和服务 | 系统环境是否落后 |

`check_tools.py` 会打印实际目录。除了基础工具，上游还把按 PID、远程机器、快速统计等参数展开成独立工具，因此适合演示 Agent 在较大工具箱里做选择。

26 个工具摆在一起时，真正要解决的是"什么时候用哪个"。可以从问题类型反推：要判断某个陌生进程是不是异常，看 `pslist` 和 `psinfo`；要确认这个进程连了哪里，用 `tcpvcon`；怀疑它加载了不该加载的模块，用 `listdlls`；文件删不掉、被占用，用 `handle64`；要判断一个可执行文件是否可信，用 `sigcheck` 看签名和版本。

区分"观察"和"取证"这两类工具也有用。`pslist`、`tcpvcon`、`coreinfo` 只读取当前状态，任何时候调用都不会改变系统；而 `accesschk` 会去读权限配置，属于安全边界更敏感的一类，让 Agent 调用前最好先确认目标路径在授权范围内。

## 2. 运行条件

这是 Windows 项目，因为 Sysinternals 二进制和 WMI 都是 Windows 能力。需要 Python 3.12+、[uv](https://docs.astral.sh/uv/) 和网络访问 `https://live.sysinternals.com/`。第一次调用时会下载并校验 Microsoft/Sysinternals 签名的工具文件。

```powershell
cd 12_FastMCP搭建MCP服务/code/实战项目/02_Sysinternals系统诊断
uv sync --group dev
```

上游服务默认把缓存放在 `%LOCALAPPDATA%\sysinternals-mcp\bin\`。先设置只读排障习惯，不要把诊断目录交给不可信 Agent。

## 3. 先检查工具目录

`check_tools.py` 只做 `tools/list`，不会执行 Sysinternals 二进制，适合课堂和 CI 检查 MCP 服务是否登记成功；当前复制版本会看到 26 个工具。

```powershell
uv run python check_tools.py
```

如果只是在 macOS/Linux 阅读本项目，可以跳过真实执行；工具目录检查需要本项目依赖环境，真实诊断必须在 Windows 上运行。

## 4. 启动 MCP 服务

stdio 适合 Claude、Cursor 等本机宿主：

```powershell
uv run sysinternals-mcp
```

HTTP 适合 LangChain Agent 通过 URL 连接：

```powershell
$env:MCP_PORT = "11074"
uv run sysinternals-mcp
```

服务地址是 `http://127.0.0.1:11074/mcp`。可以用 FastMCP CLI 或 Inspector 查看工具目录；首次真正调用某个工具时，才会触发对应二进制的下载和执行。

## 5. 接入 LangChain Agent

`agent_tools.py` 每次连接时调用 `Client.list_tools()`，把服务端当前目录转换为 LangChain `StructuredTool`。这样服务端新增工具后，Agent 适配层不用再手抄一遍清单。

Agent 依赖单独装：

```powershell
uv sync --group agent
```

模型配置读**本章自己的** `.env`，在章级 `code/` 目录（`..\..\`），不依赖其他章节：

```powershell
cd ..\..
copy .env.example .env
# 编辑 .env：填 MINIMAX_API_KEY（M Plan 密钥，sk-cp- 开头），确认 MINIMAX_MODEL
cd 实战项目\02_Sysinternals系统诊断
```

然后在本目录执行：

```powershell
$env:SYSINTERNALS_MCP_URL = "http://127.0.0.1:11074/mcp"
uv run python agent_demo.py
```

`agent_demo.py` 用的是本章 `code/` 目录下的 `model_io.py`：它从章级 `.env` 读模型配置，返回一个绑定 MiniMax 的 `ChatOpenAI`，再交给 `langchain.agents.create_agent`。

Agent 收到“排查异常进程和网络连接”后，通常会组合 `pslist` 和 `tcpvcon`，再根据返回结果决定是否继续查 `listdlls` 或 `sigcheck`。MCP 负责把工具安全地摆到桌面上，Agent 负责决定先用哪把工具。

## 6. 安全边界和排障顺序

建议让 Agent 遵循这个顺序：

1. 先读 `psinfo`，确认系统版本和上下文。
2. 再用 `pslist`、`tcpvcon` 找到异常进程和连接。
3. 需要深入时再查 `listdlls`、`handle64`、`sigcheck`。
4. 涉及权限或启动项时调用 `accesschk`、`autorunsc`。
5. 最后用 `du`、`coreinfo` 等工具补充资源信息。

工具返回的是观察结果，不是"有罪判决"。例如陌生进程不一定是恶意程序，签名缺失也不等于恶意；Agent 应给出证据、命令和下一步，而不是编造结论。

这个区分在实践里很要紧。排障任务的产出通常是一份"现象 + 证据 + 建议动作"的报告，而不是一个是非判断：观察到某个进程连接了外部地址，这是事实；说这个进程是入侵程序，那是结论，证据并不足以支撑。Agent 在这一步容易滑向后者，所以提示词里明确要求"给出证据和下一步"是必要的约束。

## 7. 来源与限制

上游项目提交版本、许可证和复制记录见 [项目来源与许可证](../项目来源与许可证.md)。Sysinternals 的下载、签名验证和 EULA 规则以 Microsoft 官方说明及上游项目为准；真实系统诊断只在你有权限的 Windows 机器上进行。
