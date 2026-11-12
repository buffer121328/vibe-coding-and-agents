# 12.6 组合、Providers、Transforms 与可见性

当服务端只有两个工具时，直接写装饰器很舒服；当团队有多个子系统时，继续把所有函数塞进一个文件，代码会迅速变得难以维护——不同子系统的工具混在一起，谁改了哪部分、谁依赖谁，都说不清。FastMCP 用 Provider 管理组件来源，用 Transform 在组件交给客户端前做改造，用 mount 把多个服务组合起来。

官方页面：[Providers](https://gofastmcp.com/servers/providers/overview)、[服务器组合](https://gofastmcp.com/servers/composition)、[转换概览](https://gofastmcp.com/servers/transforms/transforms)、[组件可见性](https://gofastmcp.com/servers/visibility)。

## 学完这一节，你应该能够

- 区分组件来源 Provider、名称改造 Transform 和服务组合 mount。
- 推导多层命名空间之后，客户端看到的实际工具名。
- 解释工具隐藏与真正业务授权的区别。

## 1. 服务器组合

### 1.1 挂载子服务

每个子服务可以独立开发、独立测试，主服务只负责装配：

~~~python
from fastmcp import FastMCP

payments = FastMCP("Payments")

@payments.tool
def refund(order_id: str) -> str:
    """退款。"""
    return "退款已受理：" + order_id

main = FastMCP("Platform")
main.mount(payments, namespace="payments")
~~~

客户端看到的工具名是 payments_refund。命名空间把不同子服务的名字隔开，避免两个子服务都有 refund 时冲突。

子服务保持独立，意味着它可以有自己的测试、自己的依赖和自己的启动方式；主服务不接管这些，只在需要时把它们挂进来。

拼接顺序是从里往外：子服务自己的名字在最前，挂载时的命名空间接在后面，父服务的命名空间再接在最后。记住这个顺序，后面的多层推导就不会算错。

### 1.2 导入和挂载的区别

| 做法 | 适合什么情况 | 特点 |
| :--- | :--- | :--- |
| mount | 子服务要保持自己的生命周期和边界 | 组件按需从子服务提供 |
| import / providers | 想把多个来源统一交给一个服务 | 可以继续加转换器 |
| 直接复制函数 | 很小的原型 | 后续容易重复和漂移 |

三者的差别也在改动成本上：复制函数是最省事的起点，也是等第二个子系统出现时最可能要付出代价的选择。

挂载不会返回一个可以继续加工的对象。官方文档（跟随 main 分支）展示了 `mount(...).add_transform(...)` 的链式写法，但本章锁定的 4.1.6 里 `mount()` 返回 None，链式调用会报错。要给某个子服务单独加 transform，把 transform 挂在子服务自己身上；要在全场统一加，挂在父服务端上：

~~~python
# 子服务自带 v1 前缀，挂载时再叠加 payments 命名空间
payments = FastMCP("Payments", transforms=[Namespace("v1")])
main.mount(payments, namespace="payments")

# 最终名字逐层拼接：子服务前缀 -> 挂载命名空间 -> 父服务前缀
# refund -> v1_refund -> payments_v1_refund -> api_payments_v1_refund
main.add_transform(Namespace("api"))
~~~

父服务端的 transform 会作用于所有来源的组件，包括挂载进来的子服务。这既是能力也是风险：加之前先确认各层命名空间不会互相打架，排错时用 `fastmcp inspect` 看最终名字。

## 2. Providers：组件从哪里来

Provider 决定组件的来源：默认的 LocalProvider 收集装饰器注册的本地组件；其他 Provider 可以从文件、Skills 目录或自定义数据源提供组件；远端 MCP 服务则用 `create_proxy()` 接进来（见 2.3）。

Provider 划清了"组件从哪来"和"组件叫什么"的界限。组件的实际身份由来源决定，名字则交给 Transform 处理；两件事分开，才能在不改子服务的前提下调整对外暴露的名字。

### 2.1 LocalProvider

直接写 mcp.tool、mcp.resource、mcp.prompt 时，组件进入默认的 LocalProvider。大多数项目不需要显式创建它。

显式创建它的场合，是你想让多个服务共享同一份组件集合，或者需要在 Provider 这一层做统一配置。

### 2.2 FileSystemProvider

文件系统提供方可以从 Python 文件自动发现 FastMCP 组件。它适合插件目录：每个文件都可以独立定义工具，主服务启动时统一加载。

使用时请明确：

- 允许加载的目录；
- 是否递归扫描；
- 依赖和导入错误如何处理；
- 插件是否可信。

不要把用户可写目录直接当成 Python 插件目录，否则加载过程本身就会执行任意代码。加载目录一旦对用户开放，就等于把执行权交了出去；把目录限制在自己的只读资产里，才能把它当成普通的组件来源。

### 2.3 远程代理：把另一个 MCP 服务接进来

代理（proxy）把另一个 MCP 服务的工具、资源和提示词接进来。你的服务端只面对客户端，实际执行发生在远端那台服务上。

FastMCP 4 的入口是 `create_proxy()`，它接受 URL、文件路径或 transport，返回一个可挂载的代理服务：

~~~python
from fastmcp import FastMCP
from fastmcp.server import create_proxy

gateway = FastMCP("Gateway")
gateway.mount(create_proxy("https://example.com/mcp"), namespace="remote")
~~~

远端服务的认证、网络超时和能力变更都要考虑。生产环境通常还要加命名空间、缓存、重试和访问控制。

代理带来的是一层间接：本地排查时，多了一段网络和一次转发。出问题时先确认远端服务本身是否正常，再看代理这层的超时与重试配置。

### 2.4 Skills Provider

Skills Provider 把 Agent Skill 暴露成 MCP 资源，适合让客户端发现一组可复用的说明、脚本和约束。Skill 是资料，不是自动执行权限；仍然要审查内容来源和文件访问范围。

暴露成资源之后，客户端读它的方式和读普通资源一样，不需要额外的调用约定。

### 2.5 自定义 Provider

当组件来自数据库、配置中心或 SaaS 注册表时，可以继承 Provider，按需实现列出和按名称获取的逻辑。实现时要记住两个请求方向：

- list：客户端问"有哪些组件"；
- get：客户端问"请给我这个名字对应的组件"。

列表结果要稳定、可排序；按名称查询要和列表暴露的名称一致。

这两个方向必须自洽：客户端先看到列表，再拿其中一个名字来取。列表里出现的名字取不到，或者取到的名字不在列表里，客户端的目录操作就会时好时坏。

## 3. Transforms：在交给客户端前改造组件

转换是组件送到客户端之前的处理环节，每个组件依次经过配置好的转换之后才被客户端看到：

    Provider -> Transform A -> Transform B -> Client

FastMCP 的转换同时处理列表和按名称获取。列表阶段改变客户端看到的目录；获取阶段把新名字映射回真实组件。

两个阶段必须一致，否则目录和实际能调用的组件会对不上：列表里报出的名字，获取阶段却映射不到，客户端就会拿到一个"看得见、叫不动"的工具。

### 3.1 Namespace

最常用的是加前缀：

~~~python
from fastmcp import FastMCP
from fastmcp.server.transforms import Namespace

mcp = FastMCP("Versioned API", transforms=[Namespace("api")])

@mcp.tool
def health() -> str:
    return "正常"
~~~

客户端看到 api_health。父服务挂载多个子服务时，命名空间几乎总是值得加。

前缀是给目录看的，调用方拿着这个名字去调用。名字一旦发布出去就很难更改，所以命名空间的取值值得在项目早期就定下来。

### 3.2 ToolTransform

工具转换可以改名、改描述、调整参数、隐藏参数和设置默认值：

~~~python
from fastmcp.server.transforms import ToolTransform
from fastmcp.tools.tool_transform import ToolTransformConfig

transform = ToolTransform({
    "api_search": ToolTransformConfig(
        name="search",
        description="搜索公开目录，不会修改数据。",
    ),
})

mcp.add_transform(transform)
~~~

需要复杂参数映射时可以使用 Tool.from_tool、ArgTransform 和 forward。适合把内部 API 变成模型容易理解的接口，但要同时维护输入映射、输出映射和错误语义。

三类映射要一起改：参数名对不上，模型传的值就进不了函数；返回结构变了，调用方的读取代码要跟着改；错误语义变了，调用方的重试判断也会失真。只改其中一类，接口就处在半新半旧的状态。

### 3.3 把资源或提示词转成工具

有些宿主只支持 tools，不支持 resources 或 prompts。FastMCP 提供转换器把它们包装成工具：

- Resources as Tools：用工具参数承载 URI；
- Prompts as Tools：用工具参数承载提示词名称和参数；
- 使用时要在工具描述里说清"这是读取或渲染，不是任意执行"。

这是一层兼容适配，不代表 MCP 的三类组件在协议上完全相同。

包装成工具之后，读写权限就落到了工具的授权模型上——这既是适配带来的好处，也意味着要重新检查一次权限。

### 3.4 Tool Search 与 Code Mode

当工具数量达到几十、几百甚至上千时，一次把完整目录塞给模型会占用大量上下文，而且多数条目与当前任务无关。Tool Search 让模型先搜索，再只拿相关工具。

Code Mode 更进一步：模型在受限沙箱中写 Python，使用 search 和 execute 编排工具。它能减少工具目录噪音，但必须有：

- 沙箱隔离；
- 超时和资源上限；
- 工具白名单；
- 审计日志；
- 禁止把长期凭据直接暴露给沙箱。

这些功能属于高级或实验性路线，先用普通工具目录建立稳定基线。

工具少的时候，直接把整份目录交给模型最省事；工具多到一定程度，搜索和编排才值得付出那部分复杂度。

## 4. 组件可见性

可见性决定某个组件出不出现在目录里，授权决定找到组件之后有没有资格执行。两者不要混淆。

~~~python
@mcp.tool(tags={"admin"})
def delete_user(user_id: str) -> str:
    """删除用户。"""
    return "已删除：" + user_id

delete_user.disable()
# 发布前或管理员策略允许时再 enable()
~~~

按标签过滤时可以使用 Visibility Transform 或自定义 Transform。安全敏感组件最好同时：

1. 在目录层隐藏；
2. 在调用层授权；
3. 在业务函数中再次检查租户和资源归属。

三层各自解决不同的问题：隐藏让组件不容易被看到，授权决定谁能调用，业务层检查确认这次调用的对象确实属于调用方。少做一层，边界就出现在那一层。

目录层隐藏解决的是"默认不暴露"，调用层授权解决的是"进来之后还要再查一次"。

## 5. 版本化组件

FastMCP 支持同名组件的多个版本：

~~~python
from fastmcp import FastMCP
from fastmcp.server.providers import LocalProvider
from fastmcp.server.transforms import VersionFilter

components = LocalProvider()

@components.tool(version="1.0")
def calculate(x: int, y: int) -> int:
    return x + y

@components.tool(version="2.0")
def calculate(x: int, y: int, z: int = 0) -> int:
    return x + y + z

api_v1 = FastMCP("API v1", providers=[components])
api_v1.add_transform(VersionFilter(version_lt="2.0"))

api_v2 = FastMCP("API v2", providers=[components])
api_v2.add_transform(VersionFilter(version_gte="2.0"))
~~~

同一个名称要么全部带版本，要么全部不带版本，不能混用。默认列表通常给客户端最高版本；需要兼容旧客户端时，用 VersionFilter 创建不同 API 面。

版本化适合接口正在演进、但又不能立刻断开老调用方的阶段。

版本过滤是在目录层做的筛选，它只影响"哪些组件会被列出"。同一个工具名出现在两个版本里时，必须确保过滤器能明确选中其中一个，否则客户端看到的名字相同、实际执行到的实现却不同。

## 6. 组合时的检查表

这七条覆盖组合场景里最容易出问题的地方：命名冲突、远端不可达、名字不可读、目录与实际不一致。

- 子服务是否有清楚的命名空间；
- 远程 Provider 是否有超时和认证；
- Transform 后的名字是否仍然可读；
- 列表和按名称获取是否使用同一套映射；
- 组件是否可能在启动后动态变化；
- 隐藏组件是否还有调用层授权；
- 版本过滤是否会把无版本组件意外隐藏。

最后一项尤其要小心：版本过滤按版本号筛选组件，没有写版本号的组件可能被一并筛掉，让本该可见的工具从目录里消失。

## 最小实验：做完就能核对

在本章 `code` 目录运行：

```bash
uv run fastmcp inspect s05_advanced_server.py --format mcp
uv run fastmcp call s05_advanced_server.py api_inventory_stock sku=A01
```

**预期结果**：最终目录含 `api_inventory_stock` 和 `api_status`；库存结果包含 `sku="A01"`、`available=42`。改用没有前缀的 `stock` 调用应失败。这里的库存是教学固定值，不连接真实库存系统。

先 inspect 再 call，是验证组合类改动最省事的顺序：inspect 给的是推导出来的最终目录，call 验证的是这个目录真的能调用。改完命名空间却不 inspect 直接调用，很容易把"名字变了"和"功能坏了"混在一起。

### 三档练习与答案要点

1. **跟做**：把 `inventory` 命名空间改成 `warehouse`。答案要点：先 inspect，再按新目录名称调用。
2. **理解**：两个子服务都有 `status` 怎么办？答案要点：用明确命名空间消除冲突，调用方仍需跟随目录变化。
3. **挑战**：隐藏一个组件后，检查目录及直接调用；再解释是否已完成访问控制。答案要点：可见性实验只证明组件暴露方式改变，真实身份、租户和数据权限另行验证。

第二题的关键是冲突发生在目录层，而不是实现层。两个子服务各自实现一个 status 本身没问题，冲突的是它们最终对外暴露的名字。

**本节验收**：不用运行代码也能推导前缀，运行后能用目录核对自己的推导。

## 官方页面

- [Providers 总览](https://gofastmcp.com/servers/providers/overview)
- [Local Provider](https://gofastmcp.com/servers/providers/local)
- [文件系统提供方](https://gofastmcp.com/servers/providers/filesystem)
- [MCP Proxy Provider](https://gofastmcp.com/servers/providers/proxy)
- [Skills 提供方](https://gofastmcp.com/servers/providers/skills)
- [自定义提供方](https://gofastmcp.com/servers/providers/custom)
- [服务器组合](https://gofastmcp.com/servers/composition)
- [工具转换](https://gofastmcp.com/servers/transforms/tool-transformation)
- [工具搜索](https://gofastmcp.com/servers/transforms/tool-search)
- [代码模式](https://gofastmcp.com/servers/transforms/code-mode)
- [命名空间转换](https://gofastmcp.com/servers/transforms/namespace)
- [资源作为工具](https://gofastmcp.com/servers/transforms/resources-as-tools)
- [提示词作为工具](https://gofastmcp.com/servers/transforms/prompts-as-tools)
- [版本管理](https://gofastmcp.com/servers/versioning)
