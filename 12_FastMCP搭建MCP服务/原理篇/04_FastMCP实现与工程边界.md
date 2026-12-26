# 原理 4：FastMCP 实现与工程边界

> 三行代码背后，框架替你做了哪些事？写一个 `@mcp.tool` 不只是挂个名字。对外提供服务还要生成参数说明、维护工具清单、接收请求、校验参数、分发到具体函数、把返回值转成协议结构。FastMCP 把这些共同工作组织起来，你主要编写工具里的业务逻辑。

本篇对照本章实际安装的 **FastMCP 4.1.6** 源码与 [官方 Python API 参考](https://gofastmcp.com/python-sdk/fastmcp-server-server)。内部类与方法帮助理解实现，可能随版本调整；业务代码应优先使用公开 API。下面提到的类名、方法名和文件路径都按本章这个版本核对过，换到别的版本，位置可能已经调整。

## 1. 先分成两条路：登记时做什么，调用时做什么

这件事要分成两个时间点来看：模块被导入、装饰器被执行的时候是一件事，收到调用请求的时候是另一件事。两条路径做的事完全不同，混在一起就很难判断某个现象发生在哪一步。

| 阶段 | 何时发生 | 主要工作 | 是否执行 greet 的业务 |
| :--- | :--- | :--- | :--- |
| **登记阶段** | 模块导入，执行装饰器时 | 读取函数说明与类型，生成 Schema，存入组件登记表 | 否 |
| **运行阶段** | 收到工具调用时 | 解析、路由、校验、注入依赖、执行和转换结果 | 是 |

给函数加 `@mcp.tool` 不会立刻发送问候，不会立刻向模型注册工具，也不会自动启动网络端口。这一刻只是把说明写进了服务端的工具清单；客户端后来发起目录请求（`tools/list`）时，才第一次看到这份工具说明。

分清这两个阶段，排错时能省下不少时间。如果客户端拿到的工具目录里根本没有某个函数，问题多半出在登记阶段：模块没有被导入、装饰器没有执行，或者登记之后又被可见性规则过滤掉了。如果目录里有这个工具，调用时却进不到函数，那问题就在运行阶段：工具查找、授权或者参数校验挡住了请求。这两类现象的排查方向完全不同，先判断现象落在哪一段，能省掉大量无效尝试。

## 2. 装饰器为什么能把函数变成可发现的工具？

装饰器在函数定义完成后立刻执行一次，返回的还是原来那个函数对象；同时它把工具元数据附到函数上，并把这份工具登记进服务端的组件清单。函数本身没有被替换，登记信息是另存了一份。

在本章 4.1.6 中，主要登记链路是：

```mermaid
flowchart TD
  F["定义 greet 函数"] --> D["FastMCP.tool：处理登记配置"]
  D --> L["LocalProvider.tool：给函数附工具元数据"]
  L --> A["LocalProvider.add_tool：创建工具组件"]
  A --> P["ParsedFunction：解析签名并生成 Schema"]
  P --> T["FunctionTool：保存函数与调用合同"]
  T --> R["本地组件登记表"]
  L --> O["返回原函数，仍可在 Python 中直接调用"]
```

具体来说：

1. `FastMCP.tool` 处理服务端的默认设置与本次配置，交给 `LocalProvider`。
2. `LocalProvider.tool` 把 `ToolMeta` 元数据附到函数，登记工具，同时返回原函数。
3. `add_tool` 创建 `FunctionTool`；其构造过程使用 `ParsedFunction.from_function` 提取名称、说明、输入与输出合同。
4. 组件被放进本地登记表，供后续发现和调用。

这四步都发生在模块导入阶段，而且是一次性的：模块导入完成后，这张清单就建立好了，客户端连上来时看到的是已经登记完成的结果。

所以在本章版本中，`greet` 仍是普通函数；登记表中的 `FunctionTool` 是另一个对象，保存着业务函数引用和工具信息。参考 [LocalProvider](https://gofastmcp.com/python-sdk/fastmcp-server-providers-local_provider-local_provider)、[FunctionTool](https://gofastmcp.com/python-sdk/fastmcp-tools-function_tool)。不要用“装饰后函数变量必然变成工具对象”的旧说法解释本章。

## 3. 类型提示如何变成 Schema？

函数签名 `greet(name: str) -> str` 是你写代码时看到的那份清单，[JSON Schema](https://json-schema.org/) 是对外发布的那份清单。框架要把前者翻译成后者，客户端才知道这个工具要什么参数、参数是什么类型、哪些必填。

**函数检查（introspection）** 指的是读取函数自身的声明信息：参数名、类型、默认值、返回注解和 docstring。它不运行函数，也不靠猜测来判断函数是做什么的——所有信息都来自函数定义和它的文档字符串。

[ParsedFunction](https://gofastmcp.com/python-sdk/fastmcp-tools-function_parsing) 在本章实现里结合 [Pydantic TypeAdapter](https://pydantic.dev/docs/validation/latest/concepts/type_adapter/) 生成和校验合同。

| Python 信息 | 如何体现在工具说明里 |
| :--- | :--- |
| 函数名 `greet` | 默认工具名，可以由登记配置覆盖 |
| docstring | 工具说明及可解析的参数说明 |
| `name: str` | `properties.name.type` 为 `string` |
| 参数无默认值 | `required` 中包含 `name` |
| 参数带默认值 | 通常成为可选参数，并描述默认值 |
| 返回注解 | 用于推导输出 Schema 与结果转换方式 |

这张表对应的是“输入”这一半：客户端提交参数时，框架按这张表校验。“输出”这一半由返回注解和本章的自动输出合同决定——服务端不需要为结果单独写一份 Schema，但需要知道返回的到底是字符串、字典还是对象，因为不同类型会被包装成不同的结果结构，客户端读取的路径也随之不同。

还有一个容易漏的动作：**依赖注入**。有些参数不需要调用方提供，而是由框架在执行请求时注入，比如 `Context` 这类内部对象。它们的类型会从公开的输入合同里隐藏掉，否则模型会被要求去填一个它根本没法构造的内部对象。

### 3.1 Python 类型提示不等于 Python 自动校验

在普通 Python 调用中，`name: str` 主要是声明。让错误参数在 MCP 调用中被拒绝，是框架执行了校验，不是 Python 看见注解后就自动挡住它。

是否允许类型转换同样取决于验证配置。例如“数字字符串能不能转成整数”和“严格要求 JSON 整数”就是两种不同策略。生成的 Schema、框架的验证模式和业务预期三者要对得上；不能把“模型会生成合法参数”当作唯一保障——服务端面对的参数不一定都来自模型。

## 4. tools/list：从服务端组件清单到客户端看到的工具目录

服务端登记了工具，不代表每个调用者都能看到全部。客户端发起 `tools/list` 时，返回的目录还要经过当前可见性与权限过滤。

本章 `_on_list_tools` 协议处理器会调用服务端的 `list_tools()`，再把内部组件转换成 MCP 工具定义，处理版本与分页后交给底层协议实现发送。这一步不涉及业务逻辑，它只决定目录长什么样。

```mermaid
flowchart LR
  Q["tools/list 请求"] --> H["协议处理器"]
  H --> P["向 Providers 获取组件"]
  P --> V["应用转换、可见性与授权过滤"]
  V --> W["转换为 MCP 工具定义"]
  W --> N["版本整理与分页"]
  N --> R["返回工具目录"]
```

**Provider（能力来源）** 是工具的出处，不同 Provider 可以来自不同的组件来源；**Transform（转换）** 在登记或输出环节调整工具信息，比如统一加上命名空间前缀，或改写对外展示的说明。有了这两层，同一个服务才能组合本地工具、代理工具和动态能力，而不必把所有函数都塞进同一个文件。

这也解释了两个现象：

- 工具写在代码里，不保证对当前调用者可见。
- 不同用户拿到的目录可以不同，但不能把“同一连接里上一个请求做了什么”当作现行协议的隐式身份或能力依据。

协议适配入口见 [MCPOperationsMixin](https://gofastmcp.com/python-sdk/fastmcp-server-mixins-mcp_operations)，组合与可见性实操见 [12.6](../06_组合转换_Providers_可见性.md)。

## 5. tools/call：一次工具调用怎样落到 Python 函数？

一次调用不会直接进到你的函数里。服务端要先判断这是哪一类协议方法，再找到对应的工具，核对参数，通过后才执行函数，最后把返回值转回协议结构。

下面画出一次普通本地工具调用的主要路径，省略后台任务与 Apps 等可选分支：

```mermaid
flowchart TD
  I["stdio 或 HTTP：收到消息"] --> J["底层协议：解析与检查请求"]
  J --> H["_on_call_tool：适配协议参数"]
  H --> C["FastMCP.call_tool：进入请求 Context"]
  C --> M["中间件与已启用的扩展处理器"]
  M --> P["解析工具名，查找组件并检查授权"]
  P --> V["FunctionTool.run：准备参数校验与依赖注入"]
  V --> E["执行 greet，获得 Python 返回值"]
  E --> T["convert_result：转成 ToolResult"]
  T --> W["协议适配：转成 MCP 结果模型"]
  W --> O["底层协议：序列化并发送响应"]
```

各段回答不同问题：

| 环节 | 负责的问题 | 不应混进去的事 |
| :--- | :--- | :--- |
| 传输与基础协议 | 消息完整吗，版本与字段合法吗，属于哪种方法？ | 业务库存是否足够 |
| 协议处理器 | 如何把 `params.name` 与 `arguments` 交给框架？ | 模型是否选对目标 |
| 中间件 | 如何统一记录、限流、缓存或增加检查？ | 用日志替代真实授权 |
| 工具查找与授权 | 当前名字对应谁，本次调用是否允许？ | 只凭工具描述放行 |
| 参数校验与注入 | 参数形状对吗，内部依赖从哪里来？ | 假定参数形状正确就业务正确 |
| 业务函数 | 真正查询、计算或修改 | 重新手写协议封装 |
| 结果转换 | 如何把 Python 值装进 MCP 内容块与结构化结果？ | 自动决定模型该怎样使用结果 |

这张表可以当成一条排错顺序来用：先确认消息本身合法，再确认框架收到了正确的 `params.name`，然后看中间件有没有拦下来，再看工具是不是找到了、权限是否放行，最后才是参数校验和业务执行。只要前面某一段直接返回了结果，后面几段就不会执行，后面的几段也就不是排查重点。

框架的 `call_tool()` 在内部执行组件分发；线上 `tools/call` 还经过传输与协议处理。**直接调用 `greet("Ford")` 则只执行普通 Python 函数，绕过 MCP 请求链。** 这三条路径不能用一次“返回值一样”就认定行为完全相同——返回值相同只说明业务函数的输出相同，中间件、授权、校验这些环节的行为未必一致。

中间件可能直接返回缓存或拒绝请求，此时不会执行函数。扩展也可能接管调用并返回任务结果。因此上图是主要路径，不能断言每份报文都一定走到最后一行函数体。

## 6. 同步与异步：什么情况下会阻塞事件循环

一个请求在等待数据库或网络返回时，可以把处理机会让给别的请求，也可以占住线程一直等到结果出来。**事件循环**是负责调度这些请求的运行时；**异步**的意义就在于等待期间不独占调度机会。

本章 `FunctionTool` 对异步函数会等待它的结果；普通同步函数默认通过工作线程执行，以减少阻塞事件循环。`run_in_thread=False` 可以选择原线程执行，但要理解调用的阻塞与取消行为。

| 写法或工作 | 要理解的边界 |
| :--- | :--- |
| 使用异步网络库并 `await` | 等网络时能给其他请求让路 |
| 在 `async def` 中直接调用阻塞库 | 函数声明异步，不会把阻塞操作自动变异步 |
| 同步函数放到线程 | 能减少阻塞调度，但线程取消不一定停止真实副作用 |
| 计算量很大的工作 | 需要评估独立进程或后台任务，不能只靠增加 `async` |

线程不是独立的权限沙箱，也不是业务事务。函数超时后，下游操作是否终止要单独判断——线程能做的只是让阻塞操作不占住事件循环，不会替你把已经发出的写操作撤回。具体调度规则见 [FunctionTool 参考](https://gofastmcp.com/python-sdk/fastmcp-tools-function_tool)，任务方案见 [12.9](../09_后台任务_版本_状态.md)。

## 7. 返回一句字符串，为什么客户端拿到一个结果对象？

你的函数只返回一个 Python 字符串，客户端收到的却是一个结构化的结果对象。这两层不是一回事：函数返回值是业务代码的产出，协议结果对象是框架对它的包装。

`greet` 返回 Python 字符串；框架的 `convert_result()` 把它转成 `ToolResult`，再由协议处理器转成 MCP 结果。本章自动输出合同会把这个简单值包装成结构化对象，例如 `{"result": "Hello, Ford!"}`，同时生成文字内容块。

协议允许的数据形状，与某个框架版本的自动包装策略也要分开看。MCP 不要求所有实现都把字符串放进名为 `result` 的业务字段；这个包装是本章框架的选择，换一个实现，这个字段名可能就不一样。见 [Tool 与 ToolResult 参考](https://gofastmcp.com/python-sdk/fastmcp-tools-base)。

### 7.1 用现有代码观察，不用重写一个协议框架

用现成的客户端跑一遍，比读代码更快看清结果长什么样。

使用 [uv](https://docs.astral.sh/uv/) 在本章 `code` 目录执行：

```bash
uv run python - <<'PY'
import asyncio
import inspect
import json

from fastmcp import Client
from s01_my_server import greet, mcp

async def main():
    print("仍是函数：", inspect.isfunction(greet))
    print("普通调用：", greet("Ford"))
    async with Client(mcp) as client:
        tool = next(t for t in await client.list_tools() if t.name == "greet")
        schema = tool.model_dump(by_alias=True)["inputSchema"]
        print("公开输入合同：", json.dumps(schema, ensure_ascii=False))
        result = await client.call_tool("greet", {"name": "Ford"})
        print("MCP 文字内容：", result.content[0].text)
        print("结构化内容：", result.structured_content)
        try:
            await client.call_tool("greet", {})
        except Exception as exc:
            print("漏传 name：", type(exc).__name__)

asyncio.run(main())
PY
```

在本章 4.1.6 环境中，会看到函数检查为 `True`、输入合同要求 `name`、两种结果都包含问候语，漏传参数则产生 `ToolError`。这个观察走内存传输；[原理 3 的 curl 示例](03_底层传输与状态机制.md) 再验证 HTTP 报文路径。

这段代码做了四件事：确认 `greet` 仍然是普通函数、直接调用一次看返回值、通过客户端列出工具并打印输入合同、最后故意漏传 `name` 观察校验行为。前三步看的是正常路径，最后一步看的是失败路径——把它们放在同一段脚本里，是为了在同一个环境里对照两种结果。

## 8. 想读源码，从这六个入口找起

整个 SDK 的文件很多，不必从头读到尾。下面六个入口覆盖了工具登记、参数解析、执行和结果转换这条主链路，从这里进去就能定位到你要看的部分。

以下路径相对于已安装包目录，符号按本章 4.1.6 核对：

| 文件与入口 | 重点看什么 | 官方参考 |
| :--- | :--- | :--- |
| `fastmcp/server/server.py`：`tool`、`list_tools`、`call_tool` | 登记配置、组件分发、中间件与授权边界 | [FastMCP Server](https://gofastmcp.com/python-sdk/fastmcp-server-server) |
| `fastmcp/server/providers/local_provider/local_provider.py`：`tool`、`add_tool` | 原函数如何附元数据，工具组件怎样入登记表 | [LocalProvider](https://gofastmcp.com/python-sdk/fastmcp-server-providers-local_provider-local_provider) |
| `fastmcp/tools/function_parsing.py`：`ParsedFunction.from_function` | 签名、隐藏依赖、输入输出 Schema 的生成 | [ParsedFunction](https://gofastmcp.com/python-sdk/fastmcp-tools-function_parsing) |
| `fastmcp/tools/function_tool.py`：`FunctionTool.run`、`_execute` | 参数校验、同步或异步执行与结果转换 | [FunctionTool](https://gofastmcp.com/python-sdk/fastmcp-tools-function_tool) |
| `fastmcp/tools/base.py`：`Tool.to_mcp_tool`、`convert_result`、`ToolResult` | 内部对象与协议定义、内容块和结构化结果 | [Tool 与 ToolResult](https://gofastmcp.com/python-sdk/fastmcp-tools-base) |
| `fastmcp/server/mixins/mcp_operations.py`：`_setup_handlers`、`_on_list_tools`、`_on_call_tool` | 方法登记、分页、错误与协议结果适配 | [MCPOperationsMixin](https://gofastmcp.com/python-sdk/fastmcp-server-mixins-mcp_operations) |

用你当前环境定位文件，避免照抄别人的 `.venv` 路径：

```bash
uv run python - <<'PY'
import inspect
import fastmcp
from fastmcp import FastMCP
from fastmcp.tools.function_tool import FunctionTool

print("包版本：", fastmcp.__version__)
print("服务端源码：", inspect.getfile(FastMCP))
print("工具源码：", inspect.getfile(FunctionTool))
PY
```

再往传输与基础协议看，可以对照 [FastMCP 官方仓库](https://github.com/PrefectHQ/fastmcp) 和 [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk)。查与你安装版本一致的代码；内部方法名和文件布局不是协议对所有语言实现的要求。

## 9. 共同协议之后，还剩哪些工程责任？

协议和框架统一了消息格式与调用流程，但不会替你判断“这次调用该不该被允许”。请求写得再规范，也不能因此就越过权限。

| 边界 | 协议与框架提供什么 | 项目还要落实什么 |
| :--- | :--- | :--- |
| 身份 | HTTP 认证机制与集成入口 | 验证凭据、有效期、适用服务和当前用户 |
| 权限 | 授权检查与可见性机制 | 对具体工具、资源、记录和状态标识逐次授权 |
| 参数 | 输入 Schema 与框架校验 | 金额、状态、范围和业务前提检查 |
| 副作用 | 传递调用与结果 | 事务、防重复、审计和必要的补偿 |
| 工具说明与返回资料 | 标准化传输结构 | 把外部内容当资料处理，不能让它自行改写宿主策略 |
| 本地服务 | 子进程与环境配置 | 合理限制文件、网络、系统权限和凭据暴露范围 |
| 模型决策 | 提供可用能力说明 | 控制开放范围，判断调用是否符合任务目标 |

这张表要逐行对照着看：左列是协议和框架已经替你解决的部分，右列是业务代码接手的部分。左列里真正涉及权限的其实只有“认证机制与集成入口”和“授权检查与可见性机制”两行，而它们提供的是入口和机制，不是结论——凭据是否有效、这个用户能不能改这一条记录，仍然要在项目里写出来。

**认证**解决的是“你是谁”，**授权**解决的是“你能做什么”。`capabilities` 表示支持哪一类能力，工具说明里的只读或破坏性标注只是给调用方的提示，两者都不能代替真正的权限检查。官方边界见 [MCP 授权规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) 与 [安全实践](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices)。

远程 HTTP 服务与本地 stdio 服务的凭据来源不同；本地运行也不能自动形成权限隔离。权限实操回到 [12.8](../08_认证_授权_OAuth.md)，部署边界见 [12.14](../14_部署_监控_沙箱_Horizon.md)。

## 10. 沿调用链排错，比反复改提示词有效

| 看到的现象 | 优先看哪一层 |
| :--- | :--- |
| 工具目录为空 | 登记是否发生、Provider 来源、当前可见性与授权 |
| 目录有工具，模型从不选择它 | 宿主是否向模型公开、工具说明、参数复杂度和上下文 |
| 模型提议了工具，服务端没有请求 | 宿主的调用策略、名称映射、客户端连接 |
| 请求到了，函数没执行 | 中间件、权限、工具查找、参数校验 |
| 函数执行了，客户端解析失败 | 返回值、输出合同、协议版本、stdout 或 HTTP 响应格式 |
| 客户端收到结果，模型回答仍不对 | 结果回填、内容筛选、模型上下文与后续判断 |
| 同一操作执行了两次 | 业务幂等、网络重试、补充输入回合、并发调用 |

这几行是按调用链从上到下排的：前三行还没到服务端，中间两行发生在服务端内部，最后两行已经出了服务端。定位时先判断现象落在哪一段，再往对应方向查，比反复改提示词有效得多——提示词只影响模型选不选这个工具，影响不到服务端内部的行为。

至此再看 `@mcp.tool`、`Client.call_tool()` 和 `mcp.run()`：它们分别站在登记、调用和服务运行三个位置上。沿着一条具体调用走一遍，就能把“函数能运行”和“模型能正确使用工具”之间每一段的责任分清楚。

[上一篇：底层传输与状态机制](03_底层传输与状态机制.md) · [返回原理篇目录](README.md) · [开始实操：12.1](../01_快速开始_从函数到MCP服务.md)
