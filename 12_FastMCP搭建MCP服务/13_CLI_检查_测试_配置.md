# 12.13 CLI、检查、测试与配置

CLI 是 FastMCP 的命令行入口：不写额外 Python，就能启动、检查、安装、调用和发现服务端。测试则是上线前的演练：先确认工具都登记到位，再确认流程走得通，最后确认异常和权限不出纰漏。

官方页面：[CLI](https://gofastmcp.com/cli/overview)、[运行服务端](https://gofastmcp.com/cli/running)、[检查服务端](https://gofastmcp.com/cli/inspecting)、[客户端命令](https://gofastmcp.com/cli/client)、[测试服务端](https://gofastmcp.com/servers/testing)、[工具指纹](https://gofastmcp.com/servers/tool-fingerprinting)、[设置](https://gofastmcp.com/more/settings)；测试框架参考 [pytest 官方文档](https://docs.pytest.org/en/stable/)。

## 学完这一节，你应该能够

- 用 CLI 检查实际工具合同，区分检查、调用和安装。
- 编写能覆盖成功与失败行为的测试。
- 说明内存测试不能替代真实传输与权限测试。

## 1. CLI 命令地图

| 命令 | 作用 |
| :--- | :--- |
| fastmcp run | 启动本地文件、工厂、URL 或配置 |
| fastmcp dev apps | 预览 Apps |
| fastmcp dev inspector | 在 MCP Inspector 中调试 |
| fastmcp install | 安装到 Claude、Cursor、Gemini 等客户端 |
| fastmcp inspect | 查看工具、资源、提示词和元数据 |
| fastmcp list | 列出远端或本地服务能力 |
| fastmcp call | 从终端调用工具 |
| fastmcp discover | 发现已配置的 MCP 服务 |
| fastmcp generate-cli | 从 Schema 生成类型化 CLI |
| fastmcp project prepare | 预构建可复用的 uv 环境 |
| fastmcp auth cimd | 创建或验证 CIMD |
| fastmcp login / whoami / logout | 登录、查看、注销 Prefect Horizon 账号 |
| fastmcp version | 打印 FastMCP、MCP 和 Python 版本 |

这张表可以按用途分成三组。第一组管服务的生命周期：fastmcp run 启动服务，fastmcp dev apps 和 fastmcp dev inspector 提供预览和调试界面。第二组是“看”：fastmcp inspect 输出工具、资源、提示词和元数据，fastmcp list 列出服务能力。第三组是“用”：fastmcp call 从终端调用工具，fastmcp discover 找出已配置的 MCP 服务。

任务 worker 不再由 fastmcp 主命令启动，而是走任务包自带的模块：

    python -m fastmcp_tasks.worker_cli worker server.py

先看当前版本和帮助：

    fastmcp version
    fastmcp --help

这两条是排查环境问题时的第一手信息。fastmcp version 打印 FastMCP、MCP 和 Python 版本，能立刻排除“装错版本”这一类原因；fastmcp --help 列出当前版本实际支持的子命令和参数。

## 2. 运行服务端

服务入口可以是 Python 文件、对象、工厂函数、URL 或 fastmcp.json：

    fastmcp run server.py
    fastmcp run server.py:mcp
    fastmcp run server.py:create_server
    fastmcp run https://example.com/mcp
    fastmcp run fastmcp.json

这两种写法的差别在于“到哪里取服务端对象”。server.py 直接指向文件里的默认对象；server.py:mcp 指定模块里的某个对象；server.py:create_server 调用工厂函数取得对象；URL 连的是已经跑在别处的服务；fastmcp.json 则把入口、依赖和环境都写进项目文件。

默认 stdio；HTTP：

    fastmcp run server.py --transport http --host 0.0.0.0 --port 9000

fastmcp run 会忽略 if __name__ == "__main__" 块。如果有异步初始化逻辑，使用工厂函数，而不是依赖 main 块。

忽略 main 块的原因是 CLI 走的是“导入对象”这条路线：它要把文件导进来、取出服务端对象，再按命令行参数决定传输和端口，所以文件末尾那个只在直接执行时才跑的主程序块不会触发。异步初始化写在 main 块里，用 CLI 启动时就会静默地不执行。

开发重载：

    fastmcp run server.py --transport http --reload

## 3. 预览和 Inspector

Apps：

    fastmcp dev apps server.py
    fastmcp dev apps server.py:mcp --mcp-port 9000 --dev-port 9090

Inspector：

    fastmcp dev inspector server.py
    fastmcp dev inspector server.py --with pandas

Inspector 默认通过 stdio 连接。测试 HTTP 服务时先单独启动 HTTP，再把 Inspector 指向 URL。

## 4. 检查服务端

inspect 把服务端对外暴露的东西打印出来——工具、资源、提示词和元数据：

    fastmcp inspect server.py
    fastmcp inspect server.py --format fastmcp
    fastmcp inspect server.py --format mcp
    fastmcp inspect server.py --format fastmcp -o manifest.json

fastmcp 格式会保留 FastMCP 元数据，例如 tags、版本和可见性；mcp 格式更接近协议线上的结果。部署前用 inspect 确认入口点、Schema 和隐藏工具。

两种格式的取舍看你要验证什么：要确认“客户端实际看到什么”，用 mcp 格式；要确认 FastMCP 侧的元数据和可见性有没有按预期登记，用 fastmcp 格式。

## 5. 列出和调用

    fastmcp list http://localhost:8000/mcp
    fastmcp list http://localhost:8000/mcp --resources --prompts
    fastmcp call http://localhost:8000/mcp greet name=Alice
    fastmcp call http://localhost:8000/mcp ping --auth none

list 默认只看工具，加上 --resources --prompts 才把资源和提示词一并列出。

Python 文件、URL、配置文件和已安装客户端中的服务都可以作为目标。需要明确来源时使用 source:name：

    fastmcp discover
    fastmcp list cursor:weather

## 6. 安装到 MCP Host

将本地服务安装到客户端：

    fastmcp install claude-desktop server.py
    fastmcp install cursor server.py --env-file .env
    fastmcp install claude-code server.py --with pandas
    fastmcp install mcp-json server.py
    fastmcp install stdio server.py

install 做的事，是把启动这个服务所需的配置写进指定客户端，让客户端以后自己把它拉起来。它主要服务于本地 stdio；远程 HTTP 服务已经在跑了，客户端需要的是地址和凭据，也就是客户端的 URL 配置和 OAuth 能力。

## 7. 生成类型化 CLI

generate-cli 根据工具 Schema 生成独立命令：

    fastmcp generate-cli http://localhost:8000/mcp
    fastmcp generate-cli server.py --output ./generated-cli

适合给人类运维或脚本调用。生成的 CLI 仍然需要处理认证、错误和服务端版本变化。生成的命令按 Schema 校验参数，能挡住参数类型错误，挡不住业务错误。

## 8. fastmcp.json

声明式配置把入口、依赖和环境放在项目文件里：

~~~json
{
  "entrypoint": "s01_my_server.py:mcp",
  "dependencies": [
    "fastmcp==4.1.6",
    "httpx>=0.27"
  ],
  "env": {
    "LOG_LEVEL": "INFO"
  }
}
~~~

之后：

    fastmcp run fastmcp.json
    fastmcp project prepare fastmcp.json --output-dir ./env
    fastmcp run fastmcp.json --project ./env

预构建环境会生成 pyproject.toml、.venv 和 uv.lock，适合部署和重复启动。

三个字段各管一件事：entrypoint 指向服务端对象，dependencies 固定运行所需的包，env 放环境变量。prepare 先把依赖装进独立目录，run 再用 --project 指回这个目录。

## 9. 环境变量和设置

FastMCP 用 pydantic-settings 管理配置：每个设置都对应一个 `FASTMCP_` 前缀的环境变量，同时支持 `.env` 文件。常用的几个：

| 变量 | 默认值 | 作用 |
| :--- | :--- | :--- |
| FASTMCP_LOG_LEVEL | INFO | 日志级别 |
| FASTMCP_TRANSPORT / HOST / PORT | stdio / 127.0.0.1 / 8000 | 默认传输和监听地址 |
| FASTMCP_STREAMABLE_HTTP_PATH | /mcp | HTTP 端点路径 |
| FASTMCP_STATELESS_HTTP | false | 无状态 HTTP，适合多 worker |
| FASTMCP_MASK_ERROR_DETAILS | false | 只把显式抛出的 ToolError 等消息发给客户端 |
| FASTMCP_STRICT_INPUT_VALIDATION | false | 严格校验输入，不做“字符串 10 变整数 10”这类强转 |
| FASTMCP_TASKS_ENCRYPTION_KEY | 未设置 | 加密任务凭据快照（由任务包提供） |

有一个变量是例外：`FASTMCP_ENV_FILE` 决定加载哪个 `.env` 文件，所以它必须作为真实环境变量设置，不能写在 `.env` 自己里面。

原因是这个变量决定的是“去读哪个文件”，而它自己就在那个文件里，写在 `.env` 中不会生效。

常见原则：

- 开发配置可以放 .env；
- 生产秘密放平台 Secret；
- 不要把 .env 提交 Git；
- 为不同环境明确 transport、host、port、log level；
- 需要持久化时显式设置 storage、OAuth 和 Docket 后端。

遇到设置不起作用时，先检查环境变量名称、加载顺序和是否在子进程里运行。完整的设置清单见官方[设置页面](https://gofastmcp.com/more/settings)。

前两条的分工是“谁来保管密钥”：.env 是仓库里的文件，只适合本地开发；平台 Secret 由部署环境托管，不进代码库。.env 进了 Git，密钥就跟着提交历史一起公开了。

## 10. 测试

安装测试依赖：

    pip install pytest pytest-asyncio

推荐在内存传输中测试，避免端口和子进程噪音：

~~~python
import pytest
from fastmcp import Client, FastMCP

@pytest.fixture
def server() -> FastMCP:
    app = FastMCP("Test")
    
    @app.tool
    def add(a: int, b: int) -> int:
        return a + b
    
    return app

@pytest.mark.asyncio
async def test_add(server: FastMCP):
    async with Client(server) as client:
        tools = await client.list_tools()
        assert any(item.name == "add" for item in tools)

        result = await client.call_tool("add", {"a": 2, "b": 3})
        assert result.data == 5
~~~

这段测试覆盖了两件事，缺一不可。第一个断言先确认工具确实出现在客户端看到的目录里——函数写对了但没登记成功，只测函数是测不出来的。第二个断言再确认调用结果符合预期。

还应测试：

- 错误参数和业务错误；
- 资源模板 URI；
- Prompt 参数序列化；
- 中间件拒绝；
- OAuth scope 和未认证请求；
- Tasks 的状态、取消和重试；
- Apps 不支持时的纯文本降级。

这份清单里的每一项都对应内存测试覆盖不到的地方：OAuth 和未认证请求要真实 HTTP 才能验，Tasks 的取消与重试要有后台任务真的在跑。

## 11. 工具指纹：给 Schema 变化装一个报警器

路由器、网关和审计系统经常需要回答一个问题：这次发布之后，某个工具的输入契约变了吗？与其让每个系统自己发明 JSON 归一化和哈希逻辑，不如用 FastMCP 已有的两个接口自己拼指纹：

- `tool.key`：FastMCP 的规范组件身份，编码了类型、名称和版本，例如 `tool:greet@1.0` 或 `tool:greet@`（无版本）；
- `tool.to_mcp_tool()`：客户端实际看到的协议层工具对象，包含输入 Schema。

把两者拼成 payload，确定性序列化后取哈希：

~~~python
import hashlib
import json

from fastmcp import FastMCP

mcp = FastMCP("demo")


@mcp.tool
def greet(name: str) -> str:
    """打个招呼。"""
    return f"Hello {name}"


async def fingerprint_tool(server: FastMCP, tool_name: str) -> str:
    tool = await server.get_tool(tool_name)
    if tool is None:
        raise ValueError(f"工具 {tool_name!r} 不存在")

    mcp_tool = tool.to_mcp_tool()
    dumped = mcp_tool.model_dump(mode="json", by_alias=True, exclude_none=True)
    payload = {"key": tool.key, "inputSchema": dumped["inputSchema"]}

    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
~~~

逐行看这个函数在保证什么。`server.get_tool(tool_name)` 先按名字取出工具对象，取不到就直接抛错，避免给一个空对象算出假指纹。`tool.to_mcp_tool()` 拿到的是客户端真正看到的那个协议对象，而不是服务端内部的表示——只有这一层才反映线上契约。`model_dump(mode="json", by_alias=True, exclude_none=True)` 把它转成普通 JSON 数据，按字段别名导出并丢掉空值，这样同一份 Schema 在不同进程里序列化出的结果完全一致。`sort_keys=True` 和 `separators=(",", ":")` 一起保证输出字节固定。

只要工具的名字、版本和输入 Schema 不变，指纹跨进程重启稳定。用 key 而不是工具名，可以让同一个工具的两个版本产生不同指纹，也避免同名的 Tool 和 Resource 撞车。

FastMCP 不预置单一的“契约哈希”，因为哪些字段算契约是应用自己决定的。按需决定 payload 里放什么：

| 字段 | 什么时候加入 |
| :--- | :--- |
| inputSchema | 永远加入，这是契约核心 |
| description | 文档漂移会影响模型路由决策时 |
| outputSchema | 下游要校验返回形状时 |
| annotations | 只读、破坏性等行为提示影响路由时 |
| _meta | 自定义元数据参与策略判断时 |

CI 里把全部工具的指纹存成清单，和上一次构建对比，就能在合并前发现 Schema 漂移：

~~~python
async def generate_manifest(server: FastMCP) -> dict[str, str]:
    manifest = {}
    for tool in await server.list_tools():
        mcp_tool = tool.to_mcp_tool()
        dumped = mcp_tool.model_dump(mode="json", by_alias=True, exclude_none=True)
        payload = {"key": tool.key, "inputSchema": dumped["inputSchema"]}
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
        manifest[tool.key] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return manifest
~~~

对比时两个方向都要查：当前指纹和基线不同，说明契约变了；基线里有而当前没有，说明工具被删了。这个机制只回答“变没变”，不回答“变得好不好”——是否兼容、要不要通知客户端，仍然由你的版本策略决定。

## 12. 排错顺序

1. fastmcp version：确认环境和版本；
2. fastmcp inspect：确认入口和 Schema；
3. fastmcp run：确认服务能启动；
4. fastmcp list：确认目录能被发现；
5. fastmcp call：确认单个操作；
6. Inspector：查看原始请求、响应和日志；
7. Client 原始协议方法：查看 cursor、meta 和错误码；
8. 最后再检查网络、OAuth、反向代理和外部依赖。

这个顺序从便宜到昂贵：前几条都是本地命令，能立刻排除配置和代码层面的问题，越往后越接近真实运行环境。

## 最小实验：做完就能核对

在本章 `code` 目录运行：

```bash
uv run fastmcp inspect s04_server_components.py --format mcp
uv sync --extra dev
```

将下面代码保存为 `lab13_test.py`，运行 `uv run python -m pytest lab13_test.py -q`：

```python
import pytest
from fastmcp import Client
from s04_server_components import mcp

@pytest.mark.asyncio
async def test_ticket_contract():
    async with Client(mcp) as client:
        good = await client.call_tool("create_ticket", {"ticket": {"title": "练习"}})
        assert good.data["title"] == "练习"
        bad = await client.call_tool(
            "create_ticket", {"ticket": {"title": ""}}, raise_on_error=False
        )
        assert bad.is_error
```

**预期结果**：测试显示 `1 passed`，空标题不会被当成成功创建。它验证目录检查与工具合同；认证、真实子进程和网络请求另用对应实验验证。

这里值得留意的是两次调用的差别：good 用默认参数调用，失败会直接抛出；bad 传了 raise_on_error=False，失败被包成返回值，再由 `bad.is_error` 判断。

### 三档练习与答案要点

1. **跟做**：增加非法优先级的测试。答案要点：未知枚举值必须失败。
2. **理解**：只断言函数算得对，漏掉了什么？答案要点：对外工具名、参数合同、结果包装、传输和权限可能仍然有问题。
3. **挑战**：保存工具指纹，修改一个必填字段后比较。答案要点：检查新增、删除和变更；指纹改变只说明合同有变化，兼容性要另判断。

**本节验收**：提供检查结果和测试输出，说明每项检查能发现哪一类问题。

## 官方页面

- [CLI 总览](https://gofastmcp.com/cli/overview)
- [运行服务端](https://gofastmcp.com/cli/running)
- [安装 MCP 服务端](https://gofastmcp.com/cli/install-mcp)
- [检查服务端](https://gofastmcp.com/cli/inspecting)
- [客户端命令](https://gofastmcp.com/cli/client)
- [生成 CLI](https://gofastmcp.com/cli/generate-cli)
- [认证工具](https://gofastmcp.com/cli/auth)
- [测试你的 FastMCP 服务端](https://gofastmcp.com/servers/testing)
- [工具指纹](https://gofastmcp.com/servers/tool-fingerprinting)
- [设置](https://gofastmcp.com/more/settings)
