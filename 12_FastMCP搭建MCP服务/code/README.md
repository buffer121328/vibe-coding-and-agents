# 第十二章配套代码

这些文件覆盖 FastMCP 全站教程里最常用的服务端、客户端、Apps、认证、任务和集成骨架。它们是教学示例，外部数据库、OAuth Provider 和真实密钥需要由你的项目补上。

所有示例的注释、docstring 和运行输出都用中文，方便对照章节阅读；类名、函数名和 API 名称保持英文原样，和官方文档一一对应。

| 文件 | 作用 | 启动方式 |
| :--- | :--- | :--- |
| s01_my_server.py | 最小 FastMCP 服务端与 greet 工具 | uv run fastmcp run s01_my_server.py:mcp |
| s02_my_client.py | 连接 HTTP 服务并调用工具 | 先启动 HTTP 服务，再运行本文件 |
| s03_app_server.py | 返回 Prefab UI 卡片的工具 | uv run fastmcp dev apps s03_app_server.py |
| s04_server_components.py | Tool、Resource、Prompt 和 Context | fastmcp inspect s04_server_components.py |
| s05_advanced_server.py | lifespan、组合、中间件和自定义路由骨架 | fastmcp run s05_advanced_server.py:mcp |
| s06_auth_server.py | scope 授权和 AuthMiddleware 示例 | 需要 HTTP 认证配置 |
| s07_task_server.py | 后台任务、TasksExtension 和进度报告 | 需要 fastmcp[tasks] |
| s08_advanced_client.py | 多来源 Client、回调和资源读取 | 先启动对应服务 |
| s09_openapi_server.py | 从 OpenAPI 规范生成 MCP | 需要 uv sync --extra openapi 和规范文件 |
| fastmcp.json | 声明式入口点和依赖 | fastmcp run fastmcp.json |
| pyproject.toml | FastMCP 版本和可选 extra | uv sync |
| uv.lock | 完整依赖锁定结果 | uv sync 自动读取 |
| model_io.py | 本章的模型工厂，读本章 `.env` 返回 ChatOpenAI | 被两个实战项目的 `agent_demo.py` 引用 |
| .env.example | 本章模型配置模板（默认 MiniMax M Plan） | cp .env.example .env |

## 快速运行

    cd 12_FastMCP搭建MCP服务/code
    uv sync
    uv run fastmcp version
    uv run fastmcp run s01_my_server.py:mcp --transport http --port 8000

另开终端：

    uv run python s02_my_client.py

### 建议的运行顺序

这些示例的依赖程度不一样，一次全跑容易在环境问题上卡住。按下面的顺序推进，每一步都能独立验证。

**第一步，把最小闭环跑通**（`s01_my_server.py` + `s02_my_client.py`）。这一步只需要 `uv sync`，不装任何 extra，也不碰外部服务。先用 `fastmcp version` 确认装好了，再用 HTTP 模式启动服务、用客户端连上去。跑通这一步说明环境、端口和客户端 URL 三处都对上了，后面出问题时可以排除这些基础因素。

**第二步，按需装 extra**。`apps`、`tasks`、`openapi` 各自解决一类问题，需要哪个装哪个：`uv sync --extra apps` 装可视化界面相关依赖，`--extra tasks` 装后台任务支持，`--extra openapi` 装 OpenAPI 转换。多个 extra 可以写在同一条命令里一次性装齐。它们互不冲突，按需组合即可。

**第三步，验证工具目录**。`fastmcp inspect` 不需要启动服务就能列出工具，用来确认登记是否成功；`fastmcp list` 和 `fastmcp call` 则针对已经跑起来的 HTTP 服务。这一步是排查工具问题的第一站：inspect 看不到工具，说明问题在服务端注册；inspect 能看到但 call 失败，说明问题在传输或参数。

**第四步，再接 Agent**。`model_io.py` 和实战项目里的 `agent_demo.py` 需要额外的模型配置，放在最后做，前面每一步都已经验证过了。

## Apps

    uv sync --extra apps
    uv run fastmcp dev apps s03_app_server.py

## Tasks

    uv sync --extra tasks
    uv run fastmcp run s07_task_server.py:mcp --transport http --port 8000

Tasks 的 Redis 后端和 OAuth Provider 需要额外基础设施；示例默认只展示代码结构。

## 使用 Inspector 和 CLI

    uv run fastmcp inspect s04_server_components.py --format fastmcp
    uv run fastmcp list http://localhost:8000/mcp
    uv run fastmcp call http://localhost:8000/mcp greet name=Alice

s01_my_server.py 直接运行时会占用标准输入输出通道，终端没有普通网页页面是正常现象。想从浏览器或客户端访问，请使用 HTTP 命令。

## OpenAPI

    uv sync --extra openapi
    uv run fastmcp inspect s09_openapi_server.py --format fastmcp

## 模型配置（只有实战项目的 Agent 演示需要）

本章的 MCP 服务本身不需要任何密钥。要把 MCP 工具挂给大模型时，用本章自己的 `.env`：

```bash
cd 12_FastMCP搭建MCP服务/code
cp .env.example .env
# 编辑 .env：填 MINIMAX_API_KEY（M Plan 密钥，sk-cp- 开头），确认 MINIMAX_MODEL
```

模板默认走 MiniMax M Plan 的 OpenAI 兼容端点 `https://api.minimaxi.com/v1`，模型默认 `MiniMax-M3.1-Flash`。M Plan 密钥和按量付费的 API Key 不互通。

`model_io.py` 是本章的模型工厂：它从本目录的 `.env` 读配置，返回一个绑定 MiniMax 的 `ChatOpenAI`。两个实战项目的 `agent_demo.py` 都通过 `sys.path` 找到它，所以本章的示例**不引用其他章节的代码或配置**。

Agent 依赖装在各自的实战项目里：

```bash
cd 实战项目/01_天气查询   # 或 实战项目/02_Sysinternals系统诊断
uv sync --group agent
```

## 实战项目

- `实战项目/01_天气查询`：Open-Meteo 天气 MCP 服务，附 `agent_demo.py`，接入 LangChain Agent。
- `实战项目/02_Sysinternals系统诊断`：Windows 系统诊断 MCP 服务，包含 12 个工具套件、26 个 MCP 工具，附 `agent_demo.py` 和动态 Agent 工具适配器。
- `实战项目/项目来源与许可证.md`：上游 GitHub 地址、MIT 许可证和再分发说明。

## 课程实验与综合作业

12.4～12.15 的最小实验都写明了运行目录、所需 extra、预期结果和验收范围。部分实验让你新建 `labNN` 文件；这些是自己的练习文件，不会替换现成示例。实验中使用 `uv sync --extra ...` 时按当前需要选择依赖；同时使用多个 extra 可以在同一命令中重复指定。

天气作业使用独立环境和 Python 3.12+：

```bash
cd 实战项目/01_天气查询
uv sync
uv run python check_assignment.py
```

- [综合作业说明](../综合作业_天气服务.md)：阶段 A 做预报与故障处理，阶段 B 验证 HTTP 身份与权限。
- [assignment_server.py](实战项目/01_天气查询/assignment_server.py)：参考实现，复用上游预报客户端。
- [check_assignment.py](实战项目/01_天气查询/check_assignment.py)：离线验收，通过 ASGI HTTP 验证合同、错误、认证和权限，不请求真实天气。

验收脚本通过后，再按作业说明验证真实网络与目标宿主。课堂静态令牌仅用于本机演练。
