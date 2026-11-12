# 小项目：给 AI 接一个真实天气查询器

假设你是一家旅行社的前台。客人说“柏林今天需要带伞吗”，前台得先确认柏林在哪里，再向气象站查询。这就是本项目的两段流程：**城市名 → 经纬度 → 天气数据**。

源码来自 [agentic-forge/mcp-weather](https://github.com/agentic-forge/mcp-weather)，上游 README 声明 MIT。完整上游说明保存在 [README.upstream.md](README.upstream.md)，本次复制提交、范围和修改记录见 [来源说明](../项目来源与许可证.md)。

## 1. 这个 demo 的范围

本章新增 `demo.py`，直接复用上游的天气客户端，只暴露两个工具，让初学者先把真实数据查出来。

| 文件 | 负责什么 |
| --- | --- |
| `demo.py` | 登记 `geocode` 和 `current_weather` 两个工具 |
| `src/forge_mcp_weather/weather/client.py` | 请求天气接口、找城市、处理返回数据 |
| `weather/models.py` | 规定天气和位置数据的字段 |
| `weather/conversions.py` | 处理温度、风速等单位换算 |
| `check_demo.py` | 检查工具目录，可选择请求真实天气 |

这几个文件的分工值得先看清楚。`demo.py` 只做工具的登记和参数声明，不含业务逻辑；真正和气象站打交道的是 `client.py`；`models.py` 和 `conversions.py` 负责把外部接口的原始返回整理成结构统一、便于工具输出的数据；`check_demo.py` 则是验收用的脚本，不参与服务运行。

上游还提供预报、空气质量和地图 UI。源码已保留，但本教程先使用两个工具；地图需要额外构建前端，不属于这个小 demo 的验收范围。

## 2. 安装和首次运行

需要 Python 3.12+，用 [uv 官方安装说明](https://docs.astral.sh/uv/getting-started/installation/) 准备环境。依赖固定到 [FastMCP](https://gofastmcp.com/) `4.1.6`。

```bash
cd 12_FastMCP搭建MCP服务/code/实战项目/01_天气查询
uv sync
uv run python check_demo.py
uv run python check_demo.py --live
```

第一条检查无需调用天气 API，应显示 `current_weather` 和 `geocode`。`--live` 会请求柏林的真实天气；时间、温度等随查询时刻变化，不应拿固定温度做验收。

数据来自 [Open-Meteo](https://open-meteo.com/en/docs)，无需在 demo 中配置 API Key。网络必须能访问它的天气和地理编码接口；商业使用、额度和数据署名要求请查服务提供方说明。

两条命令的用途不同，验收时不要混用。`check_demo.py` 不带参数时只做工具目录检查，验证的是 MCP 这一层是否通了；`--live` 才会真正请求天气接口，验证的是从工具到外部服务的完整链路。只有在目录检查通过之后再跑 `--live`，失败才说明问题出在外部服务或城市输入上，而不是工具登记本身。

## 3. 启动 HTTP 服务，再从客户端调用

```bash
uv run fastmcp run demo.py:mcp --transport http --port 8000
```

另开终端，进入相同目录：

```bash
uv run fastmcp list http://localhost:8000/mcp
uv run fastmcp call http://localhost:8000/mcp current_weather city=Berlin
uv run fastmcp call http://localhost:8000/mcp geocode city=London
```

HTTP 模式下服务一直监听端口，客户端来一次、处理一次。`check_demo.py` 使用同进程客户端，不需要开端口，更像是开张前的内部演练。两条路线都经过完整的 MCP 工具调用过程，区别只在于传输通道和进程边界。

## 4. 顺着一条请求读代码

1. `@mcp.tool` 把 `current_weather(city: str)` 登记到目录，城市必须是字符串。
2. 客户端调用 `tools/call`，FastMCP 检查输入并执行函数。
3. `OpenMeteoClient.resolve_location()` 先把城市变成坐标；同名城市可能选到另一处，先调用 `geocode` 确认候选位置。
4. `get_current_weather()` 请求天气接口。
5. 返回数据被整理为上游 `CurrentWeather` 模型，FastMCP 将它交给客户端。

这五步里有一步容易被忽略：第 3 步先做了地理编码，第 4 步才请求天气。天气接口不接受城市名，只接受坐标，所以"城市名 → 经纬度 → 天气数据"这个转换是绕不开的。同名城市的选择规则由上游的地理编码结果决定，如果返回的城市不是你想要的那一个，就该用 `geocode` 工具先看候选列表，再用坐标直接查询。

第 5 步的模型转换也不是可有可无的。外部接口返回的原始 JSON 字段名和类型都比较随意，经过 `models.py` 规范化之后，工具返回的结构才是稳定的——客户端和 Agent 不必了解上游接口的细节就能正确解析。

**MCP 不预测天气，也不负责写结论。** 它把查询能力交给宿主；宿主里的模型再根据温度、天气代码等信息回答用户。直接运行客户端不需要模型 Key。

## 5. 常见问题与练习

| 现象 | 原因和处理 |
| --- | --- |
| 查不到城市 | 换英文城市名，先调用 `geocode` |
| 天气属于另一座同名城市 | 查看候选坐标，进阶使用上游的 country/经纬度参数 |
| 请求超时 | 检查 Open-Meteo 网络访问，避免把旧数据说成实时数据 |
| 工具能列出但 live 失败 | 协议已经连通，继续排查外部 API 和城市输入 |
| 地图资源报未构建 | 本教程走 `demo.py`；上游地图 UI 另有前端构建步骤 |

练习：复用上游 `get_forecast()` 新增预报工具，限制天数，并在返回说明里区分“当前观测”和“未来预测”。继续开发前参考 [上游仓库](https://github.com/agentic-forge/mcp-weather) 与 [FastMCP Tools 文档](https://gofastmcp.com/servers/tools)。

## 6. 接入 LangChain Agent

这里的关键不是"再写一个天气函数"，而是让 Agent 看到 MCP 的工具目录。天气项目只有 `geocode` 和 `current_weather` 两个工具，`agent_tools.py` 直接手写两个 LangChain `StructuredTool`，参数签名和描述都能精确控制；Sysinternals 项目有 26 个工具，才需要 `Client.list_tools()` 动态发现。模型决定调用谁，FastMCP Client 负责真正发请求。

Agent 依赖单独装（不装也不影响上面的 MCP 验收）：

```bash
uv sync --group agent
```

模型配置读**本章自己的** `.env`，在章级 `code/` 目录，不依赖其他章节：

```bash
cd 12_FastMCP搭建MCP服务/code
cp .env.example .env
# 编辑 .env：填 MINIMAX_API_KEY（M Plan 密钥，sk-cp- 开头），确认 MINIMAX_MODEL
```

然后在本目录执行：

```bash
uv run python agent_demo.py
```

`agent_demo.py` 用的是本章 `code/` 目录下的 `model_io.py`：它从章级 `.env` 读模型配置，返回一个绑定 MiniMax 的 `ChatOpenAI`，再交给 `langchain.agents.create_agent`。密钥不会写进 MCP 服务。换句话说：天气项目只提供可调用的工具，Agent 负责理解问题并安排调用。没有模型 Key 时，仍可运行 `check_demo.py` 验证 MCP 工具目录——它完全不碰模型。

## 7. 从跟做 demo 到独立作业

[天气综合作业](../../../综合作业_天气服务.md)给出两阶段要求、失败用例、提交清单和评分标准。基础阶段新增预报、检查参数并处理上游错误；工程阶段通过 HTTP 验证三类身份。

先写自己的服务，再对照 [assignment_server.py](assignment_server.py) 和 [check_assignment.py](check_assignment.py)。参考实现独立于 `demo.py`，不影响原有两个工具的入门验收。在本目录可以离线核对答案：

```bash
uv run python check_assignment.py
```

该脚本使用替身气象站和 ASGI HTTP，请求经过应用的认证与授权路径，但不经过监听端口、代理或真实天气服务。真实 HTTP 命令和验收边界见综合作业说明。
