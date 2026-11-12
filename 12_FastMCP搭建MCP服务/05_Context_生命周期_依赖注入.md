# 12.5 Context、依赖注入与生命周期

Context 是服务端在处理一次请求时持有的上下文对象：里面有这次请求的标识、日志和进度通道、客户端信息，还有一个用来存放临时数据的字典。它只服务于当前这一次调用，不能替代数据库这类长期存储。

官方页面：[MCP 上下文](https://gofastmcp.com/servers/context)、[依赖注入](https://gofastmcp.com/servers/dependency-injection)、[生命周期](https://gofastmcp.com/servers/lifespan)。

## 学完这一节，你应该能够

- 区分当前请求的 Context、共享资源的 lifespan 与跨请求业务数据。
- 解释注入的资源为何不用让模型填写。
- 观察资源启动、使用和清理的时机。

## 1. 注入 Context

最容易理解的写法是给函数加一个类型为 Context 的参数：

~~~python
from fastmcp import FastMCP
from fastmcp.server.context import Context

mcp = FastMCP("Context Demo")

@mcp.tool
async def process_file(uri: str, ctx: Context) -> str:
    """处理文件并把过程写回客户端。"""
    await ctx.info("开始处理 " + uri)
    return "已处理：" + uri
~~~

FastMCP 会把 Context 自动注入，不会把它暴露成模型需要填写的参数。参数名可以叫 ctx、context 或别的名字，类型提示才是关键。

判断是否注入成功，看工具的输入 Schema 里有没有这个字段：有，说明它被当成普通业务参数暴露了；没有，说明注入生效了。类型提示写错，比如标成 `dict` 或某个自定义类，框架就无法识别，这个参数就会出现在目录里。

新代码也可以使用依赖默认值：

~~~python
from fastmcp.dependencies import CurrentContext
from fastmcp.server.context import Context

@mcp.tool
async def who_am_i(ctx: Context = CurrentContext()) -> dict:
    """读取当前请求的信息。"""
    return {
        "request_id": ctx.request_id,
        "client_id": ctx.client_id,
    }
~~~

两种写法拿到的是同一个对象，区别在于谁把它放进函数：写成参数类型时，框架在调用前填好；用依赖默认值时，函数自己声明"我需要一个当前上下文"，框架在解析签名时替换掉默认值。两者都是注入，模型都看不到它们。

如果工具内部还有很多层普通函数，不想层层传 ctx，可以在请求期间使用 get_context：

~~~python
from fastmcp.server.dependencies import get_context

async def write_audit(message: str) -> None:
    ctx = get_context()
    await ctx.info("audit: " + message)

@mcp.tool
async def update_order(order_id: str) -> str:
    await write_audit("update " + order_id)
    return "已更新"
~~~

get_context 只能在 MCP 请求里调用；脱离请求调用会报错。

这条限制是有意为之：没有请求就没有上下文，取出来的对象也就无从谈起。直接报错，比返回一个空对象更容易让你发现调用位置不对。

## 2. Context 能做什么

### 2.1 日志

日志不是把 print 写进服务端终端，而是把消息发回客户端：

~~~python
await ctx.debug("进入缓存查询")
await ctx.info("正在加载订单")
await ctx.warning("使用了旧字段")
await ctx.error("第三方接口失败")
~~~

客户端可以把这些消息显示在开发面板，也可以接到自己的日志系统。服务端日志和客户端可见日志要分开管理，避免把密钥、访问令牌和个人数据写进去。

### 2.2 进度

长操作要让用户知道"还在工作"：

~~~python
for index, item in enumerate(items, start=1):
    await process(item)
    await ctx.report_progress(
        progress=index,
        total=len(items),
        message="已处理 " + str(index) + " 项",
    )
~~~

如果操作已经适合后台任务，就把任务状态交给 Tasks；Context 的进度更适合当前调用仍保持打开的短时长过程。

两者的区别在调用是否保持打开。进度通知依附于当前这一次调用，调用一结束，进度通道也就随之消失；后台任务有自己的状态和生命周期，可以在客户端断开之后再查结果。

报告进度时把 progress 和 total 一起给，客户端才能算出完成比例；只报 progress 不报 total，界面上通常只剩一个看不出进度的指示。

### 2.3 访问同一个服务端的资源和提示词

服务端内部可以复用已经注册的资源和提示词：

~~~python
resources = await ctx.list_resources()
config_parts = await ctx.read_resource("data://config")

prompts = await ctx.list_prompts()
review = await ctx.get_prompt(
    "review_code",
    {"language": "python", "code": "print('ok')"},
)
~~~

这样做比在工具里复制资源和提示词的业务逻辑更容易维护。

工具和资源共用同一份注册表，所以直接按名字取用就行：改动资源的实现，工具自动跟着变，不必在两处维护同一套逻辑。取用时要按对外暴露的名字和 URI 写，不要依赖 Python 里的函数名。

### 2.4 用户征询：请用户补一个字段

在旧式握手协议（handshake）连接上，工具可以中途向用户提问：

~~~python
result = await ctx.elicit(
    "请输入发布说明",
    response_type=str,
)
if result.action == "accept":
    release_note = result.data
elif result.action == "decline":
    return "用户拒绝输入"
else:
    return "用户取消输入"
~~~

但 FastMCP 4 的现代协议（2026-07-28）去掉了"服务端中途推消息给客户端"的通道，`ctx.elicit()` 在现代连接上会直接报一个协议时代错误（era error）。现代连接改用**守卫模式（guard pattern）**：工具把"我还需要什么输入"当成一次正常返回交出去，客户端补上答案后重新调用同一个工具，工具从头再跑一遍，这次读到答案继续往下走。

~~~python
from fastmcp import Context, FastMCP
from mcp.types import ElicitRequest, ElicitRequestFormParams, InputRequiredResult

mcp = FastMCP("Booking")


@mcp.tool
async def book_flight(ctx: Context) -> str | InputRequiredResult:
    answers = ctx.input_responses
    if answers is None:  # 第一轮：还没有答案，先问
        params = ElicitRequestFormParams(
            message="你想飞去哪里？",
            requested_schema={
                "type": "object",
                "properties": {"destination": {"type": "string"}},
                "required": ["destination"],
            },
        )
        return InputRequiredResult(
            result_type="input_required",
            input_requests={
                "destination": ElicitRequest(method="elicitation/create", params=params)
            },
        )

    response = answers["destination"]  # 第二轮：客户端带回答案
    destination = response.content["destination"]
    return "已为你订好飞往 " + destination + " 的航班。"
~~~

守卫模式的三条规则：

1. `ctx.input_responses` 第一轮是 `None`，后续轮是"你上次问的键 → 客户端答案"的映射，它就是判断"现在在第几轮"的开关；
2. 工具每一轮都从头执行，不要假设上一轮的局部变量还在；需要跨轮带的小状态放进 `ctx.request_state`；
3. 轮数由客户端控制（FastMCP Client 默认最多 10 轮），业务代码看到的仍然是一次普通调用。

理解这套机制的关键是"工具自身没有状态"：每一轮都是一次全新的调用，跨轮的信息只能靠请求级的存储来传递。把这一点想清楚，第二条规则就不难理解了——上一轮的局部变量本来就不存在，指望不上。

守卫模式的代价是工具可能被反复调用。副作用强的工具要格外小心：如果每一轮都先写一次数据再检查输入，客户端的一次重试就会造成重复执行。稳妥的做法是第一轮只做校验，不产生副作用。

一个服务端可能同时服务两种协议时代的客户端。要兼容两边，用 `ctx.request_context.protocol_version` 分支选择现代守卫模式还是 `ctx.elicit()`。

### 2.5 采样：生成任务交给谁

**FastMCP 4 移除了 `ctx.sample()` 和 `ctx.sample_step()`**，原因和征询一样：现代协议下服务端没有中途向客户端发起请求的通道。需要生成文本时改走两条路：

1. **服务端自己调模型**（推荐）：用自己的 API Key、自己的重试和账单，工具对任何客户端行为一致，也能在没有客户端时单独测试；
2. **借用调用方的模型**：返回一个携带 `CreateMessageRequest` 的 `InputRequiredResult`，客户端用它已有的 `sampling_handler` 生成后把结果带回来，工具下一轮从 `ctx.input_responses` 读取。每一轮都是一次完整往返，只有"必须使用调用方模型和额度"时才值得这么做。

~~~python
import anthropic
from fastmcp import FastMCP

mcp = FastMCP("Summarizer")
llm = anthropic.AsyncAnthropic()


@mcp.tool
async def summarize(text: str) -> str:
    """用服务端自己的模型总结一段文字。"""
    response = await llm.messages.create(
        model="claude-sonnet-4-5",
        max_tokens=512,
        messages=[{"role": "user", "content": text}],
    )
    return response.content[0].text
~~~

第一条路的额外好处是账单和重试都由你控制，出问题时也只有一条链路需要排查。第二条路把生成过程交给客户端，同一个工具在不同客户端上的表现可能并不一致。

同理，`ctx.list_roots()` 也被移除；roots 和采样一样走"返回请求、下一轮读取"的模式。还在用这组旧方法的代码，升级到 FastMCP 4 时会在启动或调用时直接报错，这正是官方刻意选择的行为——让不兼容的代码立刻暴露，而不是悄悄改变语义。

征询和采样都要准备好"客户端不支持、用户拒绝或超时"的降级路径。

### 2.6 请求状态

Context 状态是这次请求内的临时数据：

~~~python
ctx.set_state("request_started", True)
started = ctx.get_state("request_started")
~~~

它只在当前 MCP 请求及其调用链里有效。下一次请求会得到新的 Context。跨请求的数据应放进数据库、文件、缓存或 Session State 后端。

判断某份数据该放哪儿，有个简单的问法：下一次请求还需要它吗？需要，就该落到后端去存；不需要，它只是这次调用算出来的中间结果，不会误用它去承载购物车这类需要长期保存的内容。

## 3. 生命周期：启动时准备，关闭时清理

数据库连接池、HTTP 客户端、模型连接等资源，不应该每次工具调用都重新创建。生命周期函数负责服务启动时的准备和退出时的清理：

~~~python
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from fastmcp import FastMCP

@asynccontextmanager
async def app_lifespan(server: FastMCP) -> AsyncIterator[dict]:
    pool = await create_pool()
    try:
        yield {"pool": pool}
    finally:
        await pool.close()

mcp = FastMCP("Lifespan Demo", lifespan=app_lifespan)
~~~

在工具里读取生命周期状态：

~~~python
from fastmcp.server.context import Context

@mcp.tool
async def query(sql: str, ctx: Context) -> list[dict]:
    pool = ctx.lifespan_context["pool"]
    return await pool.fetch(sql)
~~~

`yield` 之前是启动，之后是运行，`finally` 里是退出，这三段对应服务的整个存活期，工具调用发生在中间那一段。`finally` 保证清理一定会执行，异常退出时也不会漏掉。

生命周期函数整个服务只执行一次，产出的资源由所有工具调用共享。工具里通过 ctx.lifespan_context 取到的，就是同一个对象。

生命周期要满足三个原则：

1. 启动失败就不要继续对外提供服务；
2. 清理代码放在 finally，确保异常时也执行；
3. 不要把连接池、令牌和客户端对象直接放进工具参数 Schema。

第一条的意思是：连接池建不起来，服务就没有能力正确处理请求，此时继续对外提供服务，只会把错误推迟到被调用时才暴露。

## 4. 依赖注入的边界

依赖注入适合注入"运行时才知道"的东西：

- 当前 Context；
- 请求头、访问令牌和客户端信息；
- 生命周期资源；
- 当前用户或租户；
- 测试替身和配置对象。

业务参数仍然应该出现在函数签名里。模型需要填写的参数和框架自动注入的参数要分开，否则工具 Schema 会变得含糊。

一个实用的分层方式：

| 层 | 放什么 |
| :--- | :--- |
| 工具参数 | 用户意图和业务输入 |
| Context | 当前请求的日志、进度、能力和状态 |
| Lifespan | 服务级共享资源 |
| 外部存储 | 跨请求、跨进程和需要持久化的数据 |
| Middleware | 所有请求都要执行的横切规则 |

这张表从下往上读，可以得到一个判断顺序：能用工具参数表达的，就用参数；只能在请求期间知道的，放 Context；整个服务期间都一样的，放 Lifespan；需要活过单次请求的，交给外部存储；与业务无关、每次都要执行的，交给中间件。

## 5. 常见错误

| 现象 | 原因 | 修复 | 怎么确认 |
| :--- | :--- | :--- | :--- |
| Context 出现在工具输入表单 | 没有正确类型注解或使用了错误的对象 | 使用 FastMCP 的 Context 类型 | 看输入 Schema 里有没有这个字段 |
| 请求结束后状态消失 | Context 本来就是请求级别 | 使用数据库、缓存或 Session State | 再发起一次调用读取同一个键，值就没了 |
| 每次调用都建立数据库连接 | 把初始化逻辑写进了 Tool | 移到 lifespan | 看连接数是否随着调用次数增长 |
| get_context 在启动脚本里报错 | 当前不在 MCP 请求里 | 只在工具、资源、提示词或中间件调用链中使用 | 报错出现在模块导入或启动阶段，就是位置不对 |
| 进度没有显示 | 客户端不支持通知或调用太快 | 处理能力协商，并考虑后台任务 | 看客户端协商出的能力里有没有进度通知 |
| `ctx.sample()` 报 AttributeError | FastMCP 4 已移除该方法 | 服务端直接调模型，或返回 InputRequiredResult 借调用方模型 | 报错就发生在调用那一刻，方法本身不存在 |
| `ctx.elicit()` 报协议时代错误 | 现代连接没有服务端推送通道 | 改用守卫模式，或按 protocol_version 分支 | 看连接协商出的协议版本 |

## 最小实验：做完就能核对

在本章 `code` 目录运行：

```bash
uv run fastmcp call s05_advanced_server.py api_status
```

**预期结果**：业务数据包含 `service_name="advanced-demo"` 和 `ready=True`。`api_` 是示例的命名空间；状态来自 `ctx.lifespan_context`。CLI 退出时生命周期也会退出，但上面这次返回的是退出前的数据，不能据此声称清理已经完成。

### 三档练习与答案要点

1. **跟做**：在示例的 lifespan 进入和退出处各写一条 stderr 日志。答案要点：一次客户端运行应看到进入、使用、退出的顺序；stdout 留给 stdio 协议。
2. **理解**：能否把购物车只放在 `ctx` 里？答案要点：请求内的上下文不等于长期档案；跨请求数据需要明确用户作用域和存储。
3. **挑战**：让工具抛出 `ToolError`，核对 lifespan 仍然清理。答案要点：资源清理放在 `finally` 或上下文管理器中，并提交失败调用及退出日志。

**本节验收**：画出"启动准备 → 多次请求使用 → 退出清理"，注明哪些数据属于一笔请求。

## 官方页面

- [MCP 上下文](https://gofastmcp.com/servers/context)
- [依赖注入](https://gofastmcp.com/servers/dependency-injection)
- [生命周期](https://gofastmcp.com/servers/lifespan)
- [用户征询](https://gofastmcp.com/servers/elicitation)
- [LLM 采样](https://gofastmcp.com/servers/sampling)
- [进度报告](https://gofastmcp.com/servers/progress)
- [客户端日志](https://gofastmcp.com/servers/logging)
