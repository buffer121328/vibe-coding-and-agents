# 12.14 部署、监控、沙箱与 Horizon

在开发机上跑通，只能说明这个服务在本机可以被调用。上线还要解决地址、进程、认证、重启、健康检查、观测和扩容这些问题。FastMCP 的部署文档可以按四个方向理解：

1. 本地运行和 stdio；
2. 自建 HTTP / ASGI；
3. 受控沙箱中的 Agent；
4. Prefect Horizon 托管。

官方页面：[运行服务端](https://gofastmcp.com/deployment/running-server)、[HTTP 部署](https://gofastmcp.com/deployment/http)、[沙箱化 Agent](https://gofastmcp.com/deployment/sandboxed-agents)、[Prefect Horizon](https://gofastmcp.com/deployment/prefect-horizon)、[OpenTelemetry](https://gofastmcp.com/servers/telemetry)；观测标准参考 [OpenTelemetry 官方文档](https://opentelemetry.io/docs/)。

## 学完这一节，你应该能够

- 区分进程活着、工具可用与外部依赖可用。
- 列出部署所需的入口、依赖、身份、存储与观测配置。
- 用真实 HTTP 调用补足内存测试的范围。
- 为上线检查表里的每一项准备可核对的证据，而不是只勾选。

## 1. 本地和 stdio

stdio 适合本机 Host 启动一个子进程：

    fastmcp run server.py

它没有公开端口，边界通常由操作系统进程和宿主配置提供。适合个人工具、桌面客户端和本地文件访问；不适合让互联网直接访问。

没有对外端口，意味着外部主机连不进来，能发起调用的是能在这台机器上启动这个子进程的一方。访问控制因此落在操作系统和宿主配置上。

## 2. Streamable HTTP

开发或生产 HTTP：

    fastmcp run server.py:mcp --transport http --host 0.0.0.0 --port 8000

客户端连接：

    https://example.com/mcp

生产环境通常放在反向代理或 ASGI Server 后面，注意：

- 传输路径和尾部斜杠；
- 代理是否转发 Authorization；
- 超时和请求体大小；
- CORS、TLS 和健康检查；
- 应用状态放在哪里（数据库、Redis 或对象存储）；
- 多实例是否共享 OAuth、任务和缓存存储。

这六条各自对应一类只在生产环境才出现的问题。传输路径和尾部斜杠决定请求能不能落到 MCP 路由上；代理是否转发 Authorization 决定认证能不能通过；超时和请求体大小决定大请求会不会被截断；后两条决定多实例部署时状态还在不在。

## 3. 有状态和无状态 HTTP

### 旧式连接状态

legacy 连接会保留协议 session，旧客户端和部分交互式功能仍会用到它。扩容时必须处理粘性会话或共享状态；这是一条兼容路线，不是新服务的默认架构。

### 无状态

`2026-07-28` 现代规范让每个请求都可以落到任意实例，适合普通工具和水平扩展。协议层没有 session id；文件、任务、OAuth 和用户状态要用认证用户、租户 id 或应用自己生成的句柄作为稳定外部键。

两种模式的差别在于状态放在哪一层。legacy 把状态挂在连接上，同一个 session 的后续请求必须回到同一个实例，于是扩容要么做粘性会话，要么把状态挪到共享存储。无状态换来任意实例都能接请求；代价是跨请求要用到的数据，你得自己给它一个跨实例也能找到的外部键。

选择标准：

| 需求 | 推荐 |
| :--- | :--- |
| 普通只读 API | 无状态 HTTP + 外部缓存 |
| 交互式 UI / 文件上传 | 稳定用户作用域 + 外部存储；只有兼容旧客户端时才保留 legacy session |
| 多实例后台任务 | Redis / Valkey Docket |
| OAuth 代理 | 共享且加密的 client storage |

## 4. 自定义健康检查和 Web 框架

简单健康检查可以添加 custom route：

~~~python
from fastmcp import FastMCP
from starlette.requests import Request
from starlette.responses import PlainTextResponse

mcp = FastMCP("Health Server")

@mcp.custom_route("/health", methods=["GET"])
async def health(request: Request) -> PlainTextResponse:
    return PlainTextResponse("OK")
~~~

这个路由返回固定文本，不检查任何外部依赖。需要复杂 Web 页面、WebSocket 或已有业务 API 时，可以把 FastMCP 挂到 FastAPI / Starlette 应用中。不要让健康检查依赖一个慢速外部 API；深度依赖检查单独做诊断端点。

原因是探针会定时打这个端点。如果每次都要等一个慢速外部 API，响应时间就会随外部系统波动，探针据此可能把仍然正常的实例摘掉。把依赖检查挪到单独的诊断端点，探针只看进程自身是否存活。

## 5. 依赖和可复现构建

部署入口点要明确：

- Python 文件和对象，例如 server.py:mcp；
- pyproject.toml 或 requirements.txt；
- FastMCP 和 extra 的版本；
- 系统环境变量；
- 外部服务地址；
- 运行用户和文件权限。

这六项共同决定"同一份代码在目标机器上跑起来是不是同一件事"。入口点决定加载哪个服务端对象，依赖文件决定装哪些包，版本决定行为，环境变量和外部服务地址决定连到哪里，运行用户和文件权限决定能读写哪些文件。

生产依赖至少固定 FastMCP 主版本；Apps 的 prefab-ui、Tasks 的 Docket 和 OAuth 存储也应固定或锁定。uv.lock 能让构建环境和本地一致。

## 6. 沙箱化 Agent

沙箱 Agent 需要使用 MCP 工具，但不应该把长期云凭据直接放进沙箱。安全的做法是：

1. MCP 服务端在沙箱外验证身份；
2. 为每个请求签发短期、最小权限的凭据；
3. 只暴露允许的工具；
4. 通过网络策略限制目标；
5. 记录每次工具调用；
6. 任务和文件使用隔离的租户作用域。

这六条是一层层收窄：身份在沙箱外验证，沙箱内部只拿到短期凭据；工具清单按需暴露，没有授权的工具连名字都不出现；网络策略限制它能访问的目标；调用记录用于事后追查；任务和文件按租户隔离。核心前提是沙箱里不持有长期凭据——凭据长期存在并泄露，对方拿到的就是长期访问权。

Code Mode 和生成式 UI 也要使用同样的沙箱思想：执行时间、内存、文件、网络和依赖都设上限。

## 7. OpenTelemetry

OpenTelemetry 能让你看到一次用户请求经过哪个服务、调用哪个工具、耗时多久、在哪里失败。

FastMCP 提供原生 telemetry 插桩。生产观测至少记录：

- trace id、request id，以及业务层的用户/租户/任务 id；
- MCP 方法、工具名、组件版本；
- 总耗时和外部 API 耗时；
- 状态码、错误类型和重试次数；
- 用户、租户和部署版本的不可逆标识。

这份清单可以分成三组。标识类字段（trace id、request id、用户/租户/任务 id）把分散在不同服务里的记录串成一次完整调用。调用类字段（MCP 方法、工具名、组件版本）定位是哪条路径出的问题。指标类字段（总耗时、外部 API 耗时、状态码、错误类型、重试次数）判断影响范围和趋势。

不要把原始 token、完整 prompt、个人数据和机密工具参数无条件送进遥测系统。为高基数字段做脱敏和采样。

## 8. Horizon 托管

Prefect Horizon 提供从 GitHub 仓库部署 FastMCP 的托管路径：

1. 仓库里放 FastMCP 服务端和依赖；
2. 登录 Horizon 并授权 GitHub；
3. 选择入口点，例如 s01_my_server.py:mcp；
4. 部署后得到 `https://<name>.fastmcp.app/mcp`；
5. 用 Inspector 或 ChatMCP 验证；
6. 推送 main 自动重新部署，PR 可以生成预览。

Horizon 会忽略 if __name__ == "__main__" 块，入口点和依赖文件才是部署合同。部署前先运行：

    fastmcp inspect s01_my_server.py:mcp

写在 `__main__` 块里的启动逻辑在托管环境里不会执行，能不能被加载完全取决于入口点和依赖文件是否正确。`fastmcp inspect` 先在本地加载一遍这个入口点，路径写错、依赖缺失一类问题会在部署之前暴露。

## 9. 上线检查表

- [ ] 入口点在干净环境中可以导入；
- [ ] fastmcp version 与锁文件一致；
- [ ] HTTP 路径、TLS 和代理转发正确；
- [ ] OAuth issuer、audience、redirect URI 正确；
- [ ] 任务、缓存和 OAuth 使用共享持久化后端；
- [ ] 健康检查不会暴露秘密；
- [ ] 日志和 traces 已脱敏；
- [ ] 大响应有限制，长任务可取消；
- [ ] 工具 Schema 和组件版本已保存；
- [ ] 旧版本有下线和回滚方案。

逐项对应到前面几节的判断依据：入口点和版本看依赖清单；HTTP 路径和代理转发看反向代理那一段；OAuth 三项和共享后端看有状态与无状态的选择。每项都要有可核对的证据——一次请求的实际响应、一份配置的实际取值。

## 最小实验：做完就能核对

在本章 `code` 目录，终端一运行：

```bash
uv run fastmcp run s05_advanced_server.py:mcp --transport http --host 127.0.0.1 --port 8000
```

另开终端检查两个不同层面：

```bash
curl --fail http://127.0.0.1:8000/health
uv run fastmcp call http://127.0.0.1:8000/mcp api_status
```

**预期结果**：健康检查返回 `OK`；工具返回 `ready=True` 和服务名，stderr 出现调用耗时。前者证明健康端点可达，后者证明 MCP 路径可用；这个示例没有真实数据库，也未启用认证，不能把两次成功当成完成生产部署。

两条命令覆盖两个不同层面，缺一不可。只跑健康检查成功，只能说明有进程在监听端口并返回了 OK。

### 三档练习与答案要点

1. **跟做**：换端口，故意用旧地址调用。答案要点：旧地址失败，新地址成功；先查地址再改业务。判断依据是两组结果方向相反：旧端口连不上，新端口正常响应。
2. **理解**：`/health` 返回 OK，但天气工具报错，应查哪里？答案要点：工具日志、参数、权限和上游依赖；健康端点不证明所有业务正常。判断顺序是先看工具有没有收到这次调用：没有日志说明请求没到工具，多半是路径或认证。
3. **挑战**：通过反向代理调用，并提交授权头转发、超时和回滚的验证记录。答案要点：依照本节上线清单逐项给证据；只有实际启用并验证的能力才能标为完成。判断依据是每一项都能指到一次实际执行的记录。

**本节验收**：提交健康请求、工具请求及对应日志，并列出当前环境尚未配置的生产能力。

## 官方页面

- [运行你的服务器](https://gofastmcp.com/deployment/running-server)
- [HTTP 部署](https://gofastmcp.com/deployment/http)
- [沙箱化 Agent](https://gofastmcp.com/deployment/sandboxed-agents)
- [Prefect Horizon](https://gofastmcp.com/deployment/prefect-horizon)
- [项目配置](https://gofastmcp.com/deployment/server-configuration)
- [OpenTelemetry](https://gofastmcp.com/servers/telemetry)
