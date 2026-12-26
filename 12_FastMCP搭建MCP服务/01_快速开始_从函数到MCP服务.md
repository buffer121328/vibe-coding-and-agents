# 12.1 从 Python 函数到 MCP 服务端

> 这一节只做一件事：把一个普通的 Python 函数登记成 MCP 工具，并分别用 stdio 和 HTTP 跑起来。

第一次接触 MCP，建议先读 [原理篇](原理篇/README.md)：其中解释 MCP 与模型工具调用的关系、完整报文与底层传输，再回到本节动手。已经跑过示例、想看 `@mcp.tool` 背后如何登记和校验，可对照 [FastMCP 实现与工程边界](原理篇/04_FastMCP实现与工程边界.md)。

## 先分清 MCP 里的四个角色

MCP 涉及四个角色，职责各不相同。把它们分开理解，后面所有内容都会顺很多：

1. `greet(name)` 是真正干活的 Python 函数，业务的实际逻辑写在这里；
2. `@mcp.tool` 是一个登记动作，它把这个函数注册为服务端对外提供的一个工具；
3. `FastMCP` 是服务端对象本身，负责维护工具清单、按 MCP 协议收发消息；
4. MCP 客户端是调用方，它按服务端给出的清单发起调用，不需要知道函数内部怎么实现。

这四层是分开的，不是同一个东西的不同叫法。分开之后，每一层都可以独立替换：业务函数换成任何 Python 实现都行，客户端可以是官方客户端、桌面宿主，也可以是别的程序，而 MCP 客户端和业务函数之间隔着一层协议。

MCP 的重点是**把能力接成一套标准接口**。同一个工具可以被本地宿主、远程客户端或支持 MCP 的 LLM 客户端使用，工具内部的 Python 业务逻辑不必为每种使用方重写一份。

### 这一节的术语卡

- **MCP（Model Context Protocol）**：让 AI 应用用统一方式发现和调用外部工具、资源及其他上下文能力的开放协议，好比给不同品牌的设备规定同一套接口尺寸。
- **Server（服务端）**：真正暴露工具的一方。它不等于"只能放在云上"，本地 Python 进程也可以是服务端。
- **Tool（工具）**：一个有名称、参数和返回值的可调用操作，例如查天气、读数据库或发送问候。
- **Client（客户端）**：连接服务端、发现能力并发起调用的一方。
- **Transport（传输）**：客户端和服务端传消息的通道。本节先学 stdio 和 HTTP。

## 学完这一节，你应该能够

- 用三行核心代码创建一个 `FastMCP` 服务端；
- 用 `@mcp.tool` 注册有类型提示的 Python 函数；
- 判断什么时候用 stdio，什么时候用 HTTP；
- 解释 `python s01_my_server.py` 和 `fastmcp run s01_my_server.py:mcp` 的行为差异；
- 用 CLI 指定传输方式和端口，而不改业务函数。

## 第一步：创建一个空的服务端

新建 `s01_my_server.py`：

```python
from fastmcp import FastMCP

mcp = FastMCP("My MCP Server")
```

`FastMCP("My MCP Server")` 创建的是服务端对象。此时服务端还没有登记任何工具，但它已经有了名字，以及一个可以继续登记组件的入口。

这一行里有两处值得注意。`FastMCP` 是类，`FastMCP(...)` 才是实例——`mcp` 这个变量持有的是实例，后续所有装饰器都挂在它上面。括号里的字符串是服务端的名称，它会出现在客户端看到的工具清单里，起的是标识作用，写清楚一点便于日后排查。

配套代码在 [`code/s01_my_server.py`](code/s01_my_server.py)。

## 第二步：登记第一个工具

```python
from fastmcp import FastMCP

mcp = FastMCP("My MCP Server")


@mcp.tool
def greet(name: str) -> str:
    return f"Hello, {name}!"
```

这里有三个值得停下来看的地方：

| 写法 | 作用 | 说明 |
| :--- | :--- | :--- |
| `@mcp.tool` | 把函数注册到当前服务端 | 注册之后，客户端才能在工具清单里看到它 |
| `name: str` | 声明参数类型 | 客户端按这个类型准备参数，参数不对会被提前拒绝 |
| `-> str` | 声明返回值类型 | 工具的返回结构对调用方是明确的 |

类型提示不是装饰品。它让工具的输入输出更容易被客户端理解，也让参数错误更早暴露：没有类型提示时，参数错误要等到函数执行到那一行才暴露，而有类型提示时，校验发生在函数被调用之前。函数名、参数名、类型提示和 docstring 一起构成了工具对外的说明，客户端正是依据这些信息来组织调用。

注意装饰器写在了 `def` 上面，函数定义本身没有变。`greet` 依然是一个普通函数，你可以照常调用它、给它写单元测试、把它 import 到别的模块。装饰器在定义执行的那一刻把这个函数登记到 `mcp` 上，同时把函数本身原样返回，所以调用方式不受影响。

> 💡 **先记住边界**：`@mcp.tool` 负责"登记和描述"，不会替你实现业务。真正的逻辑仍然在 `greet` 函数里。

## 第三步：让脚本可以直接运行

完整的最小服务端如下：

```python
from fastmcp import FastMCP

mcp = FastMCP("My MCP Server")


@mcp.tool
def greet(name: str) -> str:
    """返回一条简单的问候语。"""
    return f"Hello, {name}!"


if __name__ == "__main__":
    mcp.run()
```

`if __name__ == "__main__":` 可以理解成"只有把这份文件当成主程序直接执行时，服务才真正开始对外提供服务"。当文件被别的模块导入时，函数和服务端对象依然会被创建，但不会意外启动一个监听过程。这一点在后面用 CLI 启动时会再次出现。

注意这里补了一句 docstring。它不是必填的，但值得一开始就写上：这个字符串会随工具一起发给客户端，是模型判断"这个工具该用来干什么"的主要依据之一。

运行：

```bash
cd 12_FastMCP搭建MCP服务/code
uv run python s01_my_server.py
```

这条命令使用默认的 **stdio** 传输。它会等待 MCP 客户端通过标准输入输出与它交谈，因此终端里没有普通网页那样的欢迎页面是正常的。不要把它误判成"程序没启动"。

### stdio 下不要把业务日志写到 stdout

stdio 通道本身要承载协议消息。服务端如果把调试文本随手 `print()` 到 stdout，协议内容和日志就会混在一起，客户端读到的不再是合法的协议报文，也就无法继续解析。

教学阶段可以把日志写到 stderr：

```python
import sys

print("服务已启动", file=sys.stderr)
```

stdout 留给协议，stderr 留给诊断信息，两条流互不干扰。真正的日志系统也应明确区分这两类输出。

这个坑的隐蔽之处在于：直接运行服务端时终端看起来一切正常，只有客户端接上来才会报错，而且报错信息往往指向"JSON 解析失败"，很容易让人去查协议实现，而真正的原因是往 stdout 写了一行调试文本。写日志前先想清楚这条信息走哪条流。

## 两种传输方式怎么选？

传输方式决定了客户端和服务端之间用什么方式传消息：

| 传输 | 适合场景 | 运行位置 | 特点 |
| :--- | :--- | :--- | :--- |
| **stdio** | 本地桌面宿主、同一台机器上的脚本 | 客户端启动并管理服务端子进程 | 客户端直接读写子进程的输入输出，短而直接 |
| **HTTP** | 远程服务、多个客户端、容器或云平台 | 服务端监听网络端口 | 走网络，跨进程、跨机器都能访问 |

业务函数 `greet` 不需要因为换传输而重写。通常只改变服务端的启动方式。

判断时可以从两个问题入手。第一，这个服务要不要被别人访问到？如果只给同一台机器上的客户端用，stdio 更省事，连端口都不用占用，也不用考虑鉴权。第二，这个服务要不要同时服务多个客户端？stdio 下客户端启动并管理服务端子进程，是一对一的关系；HTTP 监听固定端口，谁连都行，但也就意味着要开始考虑端口占用、鉴权和部署这些问题。

### 方式 A：在 Python 代码里指定 HTTP

官方 Quickstart 给出的 HTTP 版本是：

```python
from fastmcp import FastMCP

mcp = FastMCP("My MCP Server")


@mcp.tool
def greet(name: str) -> str:
    return f"Hello, {name}!"


if __name__ == "__main__":
    mcp.run(transport="http", port=8000)
```

直接运行：

```bash
uv run python s01_my_server.py
```

这种写法适合你明确希望"这个文件直接运行时就是 HTTP 服务"的场景。传输方式写在代码里，读代码的人一眼就能看到服务会以什么方式启动。

### 方式 B：让 FastMCP CLI 决定传输

更适合教学和部署的做法，是保留文件里的默认入口，然后用 CLI 覆盖传输：

```bash
uv run fastmcp run s01_my_server.py:mcp --transport http --port 8000
```

`s01_my_server.py:mcp` 的意思是：导入 `s01_my_server.py`，取出其中名为 `mcp` 的服务端对象。

CLI 也可以用默认 stdio 运行它：

```bash
uv run fastmcp run s01_my_server.py:mcp
```

两种方式的差别在于"谁决定运行参数"。方式 A 把传输和端口写死在业务文件里，换环境时得改代码；方式 B 把这些留给命令行，同一份文件在不同环境里可以用不同参数启动。业务逻辑本身在两种方式下完全一致。

### `fastmcp run` 为什么不会执行 `__main__`？

CLI 走的是"导入对象"路线：它需要读取 `s01_my_server.py:mcp`，再由命令行参数决定传输、端口等运行选项，所以不会执行文件里 `if __name__ == "__main__":` 下面的代码。

这个区别可以用表格记：

| 启动方式 | 是否执行 `__main__` | 传输从哪里来 | 典型用途 |
| :--- | :---: | :--- | :--- |
| `python s01_my_server.py` | ✅ | `mcp.run(...)` 的代码 | 脚本式运行、给客户端当子进程 |
| `fastmcp run s01_my_server.py:mcp` | ❌ | CLI 默认值或参数 | 开发、部署、切换端口 |

## 一次完整运行示例

打开两个终端。

**终端一：启动 HTTP 服务：**

```bash
cd 12_FastMCP搭建MCP服务/code
uv run fastmcp run s01_my_server.py:mcp --transport http --port 8000
```

**终端二：稍后用客户端调用：**

```bash
cd 12_FastMCP搭建MCP服务/code
uv run python s02_my_client.py
```

第二条命令会在下一节解释。你现在只需要知道：HTTP 服务的 MCP 入口是 `http://localhost:8000/mcp`，末尾的 `/mcp` 是客户端连接地址的一部分。

两个终端要分开，是因为 HTTP 服务会一直占着端口不退出，而客户端脚本需要另开一个进程去连接它。如果在同一个终端里连着跑第二条命令，服务根本还没来得及接受连接。

## 常见卡点

| 现象 | 可能原因 | 处理方式 |
| :--- | :--- | :--- |
| 直接运行后终端像"卡住" | stdio 服务正在等待客户端 | 保持进程运行，交给 MCP 客户端连接；不要期待浏览器页面 |
| `fastmcp run` 找不到对象 | 模块路径或对象名写错 | 确认文件里确实有 `mcp = FastMCP(...)`，并写成 `文件名:mcp` |
| HTTP 客户端连不上 | 服务没启动、端口不一致或地址漏了 `/mcp` | 先确认服务命令、端口和客户端 URL 完全一致 |
| 工具参数校验失败 | 类型提示与传入数据不匹配 | 对照函数签名，先传一个最小合法值 |
| stdio 客户端报协议解析错误 | 服务端把调试文字写到了 stdout | 把日志移到 stderr 或正式日志系统 |
| 改了代码但旧服务仍在运行 | 旧进程还占着端口 | 停掉旧进程后重新启动，再确认端口没有被其他程序占用 |

这些现象的判断顺序也有讲究。先分清是"服务端根本没起来"还是"起来了但客户端连不上"：直接运行后终端完全没输出、也没有报错，通常是正常等待；连上后出现协议解析错误，问题多半出在服务端往 stdout 写了多余内容；HTTP 连不上则先核对三处——服务命令、端口、客户端 URL 里的 `/mcp` 后缀。

## 三档练习

1. **跟做**：把 `greet` 改成 `add(a: int, b: int) -> int`，返回两个整数之和。
2. **理解**：分别用 `python s01_my_server.py` 和 `fastmcp run s01_my_server.py:mcp --transport http --port 8000` 启动，写出两者的传输方式和 `__main__` 行为。
3. **挑战**：为工具补一个 docstring，并把客户端传入的姓名改成命令行参数；先保证工具逻辑正确，再考虑输入为空的处理。

### 练习答案要点

- `@mcp.tool` 是登记动作，函数体仍然是业务逻辑；
- stdio 适合本机进程之间的协议通信，HTTP 适合网络访问；
- `python` 执行主代码块，CLI 导入服务端对象后由 CLI 接管运行参数；
- 空名字属于业务规则，可以在函数中明确返回提示，也可以用类型/校验模型提前拒绝。

第 3 档练习里"先保证逻辑正确，再考虑边界"这个顺序值得留意。把姓名改成命令行参数时，先让参数确实能传进来、能打印出来，再去处理空字符串。两种改法混在一起做，出问题时很难分辨是参数没接上还是校验写错了。

## 本节小结

FastMCP 的最小闭环只有四步：

1. `from fastmcp import FastMCP`；
2. `mcp = FastMCP("...")`；
3. 用 `@mcp.tool` 注册普通 Python 函数；
4. 用 `mcp.run()` 或 `fastmcp run` 启动。

先把这四步跑通，再加入客户端、UI 和部署。一次只改变一个零件，排错时才知道问题出在函数、注册、传输还是客户端。

## 官方参考

- [FastMCP 中文快速开始](https://gofastmcp.com/getting-started/quickstart)
- [FastMCP 官方 Quickstart：Create a Server / Add a Tool / Run the Server](https://gofastmcp.com/getting-started/quickstart)
- [FastMCP 官方安装说明](https://gofastmcp.com/getting-started/installation)
- [Model Context Protocol 官方站点](https://modelcontextprotocol.io/)

**下一节：** 用异步 `Client` 调用 HTTP 服务，并让工具返回一张能在对话里直接显示的可视化卡片。
