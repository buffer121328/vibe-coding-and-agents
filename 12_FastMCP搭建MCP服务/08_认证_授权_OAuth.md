# 12.8 认证、授权与 OAuth

认证回答"你是谁"，授权回答"你能做什么"。这两件事必须分开，因为依据的材料不同：认证依据访问令牌或 OAuth 身份判断调用方是谁，授权依据 scope、role、tag、租户和资源归属判断这个身份能访问哪些组件。FastMCP 把两件事分成两套接口：

- **Authentication**：验证访问令牌或 OAuth 身份；
- **Authorization**：根据 scope、role、tag、租户和资源归属决定能不能访问。

认证主要发生在 HTTP、SSE 或 Streamable HTTP。stdio 是本机父进程直接拉起子进程，没有 OAuth 请求链；在 stdio 中不要假装有远程用户身份。能拿到调用方身份的前提是有一次真实的网络请求可以携带凭据，stdio 下这条路径不存在。

官方页面：[身份验证](https://gofastmcp.com/servers/auth/authentication)、[令牌验证](https://gofastmcp.com/servers/auth/token-verification)、[授权](https://gofastmcp.com/servers/authorization)、[OAuth 认证](https://gofastmcp.com/clients/auth/oauth)；JWT 格式可查 [RFC 7519](https://www.rfc-editor.org/rfc/rfc7519)。

## 学完这一节，你应该能够

- 区分认证"你是谁"和授权"你能做什么"，理解 scope 是权限清单。
- 分别验证无身份、身份有效但权限不足、权限足够三个情况。
- 说明课堂静态令牌与真实身份平台的适用边界。

## 1. 先选保护方式

| 场景 | 推荐方式 |
| :--- | :--- |
| 本地开发、单机 stdio | 不配置远程认证，控制本地启动权限 |
| 内部 HTTP 服务 | Bearer Token 或 JWT 验证 |
| 对外 SaaS | 外部 OAuth / OIDC Provider |
| 需要兼容旧 OAuth 服务 | OAuth Proxy 或 OIDC Proxy |
| 服务端自己管理用户和令牌 | Full OAuth Server |
| 多个上游身份源 | Multi Auth |
| 后台服务 / CI / 服务间调用 | Client Credentials 或 Private Key JWT |
| 只想限制某一批工具 | 组件级 auth 或 AuthMiddleware |

这张表实际按"谁来发令牌"排列：靠前的几行是本地起步，中间几行是接入现成的身份平台，最后几行是服务端自己承担发证职责。选得越靠前，FastMCP 需要管的越少；选得越靠后，密钥、存储、客户端注册的维护成本越高。

认证配置最好放环境变量或部署平台密钥中，不要把 client secret 和签名密钥写进 Git：这些值一旦进了版本库，即使后来删除，历史提交里仍然能取回，轮换成本远高于一开始就放对位置。

## 2. Bearer Token 和 JWT

最简单的远程保护是要求 `Authorization: Bearer <token>`。如果令牌是 JWT，服务端可以验证签名、issuer、audience、过期时间和 scopes：

~~~python
import os
from fastmcp import FastMCP
from fastmcp.server.auth.providers.jwt import JWTVerifier

auth = JWTVerifier(
    jwks_uri=os.environ["MCP_JWKS_URI"],
    issuer=os.environ["MCP_TOKEN_ISSUER"],
    audience=os.environ["MCP_TOKEN_AUDIENCE"],
    required_scopes=["mcp:read"],
)

mcp = FastMCP("Protected API", auth=auth)
~~~

这段配置里有四项约束。`jwks_uri` 指向身份平台的公钥集合地址，服务端靠它验证签名，公钥轮换由这个地址负责；`issuer` 和 `audience` 限定"这个令牌是谁签的、发给谁"，必须与身份平台登记的值一致，否则合法令牌也会被拒；`required_scopes` 是调用方必须持有的权限清单，缺一项就拒绝。

本地测试可以使用静态 Bearer Token；生产环境更适合让身份平台签发短期 JWT，并通过 JWKS 轮换公钥。静态令牌对所有客户端都是同一个凭据，一旦泄露只能整体更换；短期 JWT 的粒度更细，也更容易配合后面提到的可撤销 refresh token 使用。

客户端传 token：

~~~python
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport

transport = StreamableHttpTransport(
    "https://api.example.com/mcp",
    headers={"Authorization": "Bearer " + token},
)
client = Client(transport)
~~~

客户端把同一个令牌放进 `headers`，服务端按 `Authorization: Bearer <token>` 的格式读取，两端因此对上同一个约定。注意这里传的是服务地址，不是令牌端点——令牌端点由传输层按服务端公布的 OAuth 元数据去发现。

具体 transport 构造方式会随 FastMCP 版本和传输类型变化，先用官方客户端页面核对。

## 3. 组件级授权

授权检查是接收 AuthContext 的函数，返回 True 允许、False 拒绝。多个检查是 AND 关系：

~~~python
from fastmcp import FastMCP
from fastmcp.server.auth import require_scopes

mcp = FastMCP("Scoped Server")

@mcp.tool(auth=require_scopes("admin"))
def admin_operation() -> str:
    """需要 admin scope。"""
    return "ok"

@mcp.tool(auth=require_scopes("read", "write"))
def write_report() -> str:
    """同时需要 read 和 write。"""
    return "written"
~~~

AND 关系意味着任何一条检查拒绝，工具都不会执行；写报告那条要同时满足两个 scope，缺一个都不行。要放宽其中一条，改的是那条规则本身，而不是绕开整个检查列表。

可以按标签统一限制：

~~~python
from fastmcp.server.auth import restrict_tag
from fastmcp.server.middleware import AuthMiddleware

mcp = FastMCP(
    "Tagged Server",
    middleware=[
        AuthMiddleware(auth=restrict_tag("admin", scopes=["admin"]))
    ],
)

@mcp.tool(tags={"admin"})
def rotate_key() -> str:
    return "rotated"
~~~

`tags={"admin"}` 把工具归到一组，`restrict_tag("admin", scopes=["admin"])` 规定这一组要求 admin scope，AuthMiddleware 让这条规则对目录和执行同时生效。

组件级授权同时影响目录可见性和直接访问；不满足条件的组件通常会从列表中消失，直接查找也会得到 not found。这既是保护也是代价：客户端看不到自己不能用的工具，也就不会浪费一次注定失败的调用。

scope 是 OIDC 标准字段，到处都是同一个名字；而角色（role）和分组（group）不是标准，每家身份平台把角色放在不同的 claim 里。`require_roles` 负责比较，并让你用 `extract` 函数告诉它去哪里找：

~~~python
from fastmcp.server.auth import require_roles


def keycloak_roles(claims: dict) -> list[str]:
    return claims["realm_access"]["roles"]


@mcp.tool(auth=require_roles("admin", extract=keycloak_roles))
def admin_operation() -> str:
    """需要 admin 角色。"""
    return "ok"


@mcp.tool(auth=require_roles("admin", "auditor", extract=keycloak_roles))
def audited_admin_operation() -> str:
    """同时需要 admin 和 auditor 两个角色。"""
    return "ok"
~~~

`extract` 拿到的是完整 claims，返回一个字符串列表，框架再按你给出的角色名去比对。第二个工具要求两个角色同时具备，同样是 AND 关系。

常见的 claim 位置：Keycloak 在 `realm_access.roles`，Microsoft Entra 在 `roles`，AWS Cognito 在 `cognito:groups`，Auth0 在 `permissions`——接入前先用自己的租户 token 实际打印确认。角色不足只会得到普通的 `AuthorizationError`，因为 OAuth 没有"申请某个角色"的机制；只有缺少 scope 时才会返回 `InsufficientScopeError`，并告诉客户端还需要补哪些 scope。

## 4. 自定义授权

适合把组织角色、租户、资源归属和外部权限服务接进来：

~~~python
from fastmcp.server.auth import AuthContext
from fastmcp.exceptions import AuthorizationError

def require_premium(ctx: AuthContext) -> bool:
    if ctx.token is None:
        return False
    return ctx.token.claims.get("plan") == "premium"

def require_verified_email(ctx: AuthContext) -> bool:
    if ctx.token is None:
        raise AuthorizationError("需要登录")
    if not ctx.token.claims.get("email_verified"):
        raise AuthorizationError("请先验证邮箱")
    return True

@mcp.tool(auth=[require_premium, require_verified_email])
def premium_report() -> dict:
    return {"status": "ok"}
~~~

`ctx.token.claims` 拿到的是令牌里的自定义声明，业务自己的判断就从这里出发。两个检查的写法不同：`require_premium` 用返回 False 表示拒绝，`require_verified_email` 用抛异常表示拒绝并附带原因。被拒绝时工具体都不会执行，区别只是调用方能不能读到具体原因。

同步和异步检查都可以使用。外部权限服务失败时，默认应按拒绝处理，避免网络故障变成越权。

## 5. OAuth 2.1 角色

FastMCP 文档里的 OAuth 路线可以拆成四类：

### 5.1 Remote OAuth

FastMCP 负责 MCP 端点，用户登录交给 Auth0、WorkOS、Google、GitHub、Azure、Keycloak、Cognito、Descope 等外部身份平台。服务端验证它们发出的令牌。登录页面、密码策略、账号找回都在外部平台，认证逻辑不落在你的代码里。

### 5.2 OAuth Proxy

MCP 客户端只懂 MCP 的授权发现和回调，但旧身份平台的 OAuth 细节不完全匹配时，用 Proxy 把两套流程接起来。代理通常要保存临时 state、客户端注册和上游 token，因此需要持久化、加密存储。两边的差异集中在代理内部：上游的授权码、state 和令牌格式在这一层翻译成 MCP 客户端能理解的样子。

### 5.3 OIDC Proxy

已有 OIDC Provider 时，用 OIDC Proxy 把 discovery、授权码、token 和 claims 映射到 FastMCP 的认证上下文。Provider 已经提供了 discovery、授权码、token 和 claims，映射之后就能直接填进认证上下文。

### 5.4 Full OAuth Server

服务端自己负责注册客户端、登录用户、签发和刷新令牌、验证 token。只有在确实需要自托管身份系统时才选它；多数业务更适合成熟的外部身份平台。自己承担发证意味着客户端注册、令牌签发与轮换、撤销和密钥保管都要自己维护。

### 5.5 机器对机器：没有浏览器时的认证

上面的流程都假设有一个真人能打开浏览器登录。后台服务、定时任务、CI 流水线、一个 MCP 服务去调另一个 MCP 服务——这些场景没有用户在场，走的是 OAuth 2.0 的 client credentials 授权：客户端直接拿自己的凭据去授权服务器换 token，没有跳转、没有同意页、没有用户。

~~~python
from fastmcp import Client
from fastmcp.client.auth import ClientCredentialsOAuthProvider

auth = ClientCredentialsOAuthProvider(
    client_id="my-client-id",
    client_secret="my-client-secret",
    scopes=["read", "write"],
)

async with Client("https://example.com/mcp", auth=auth) as client:
    await client.list_tools()
~~~

注意传给它的是 **MCP 服务地址**，不是 token 端点——token 端点会从服务端的 OAuth 元数据里自动发现。token 默认缓存在内存里，过期后下一次请求自动重新获取；因为重新获取只是一次非交互请求，进程重启丢掉缓存也没有代价。代价是它拿到的始终是机器身份而不是某个具体用户的身份，授权设计要按服务账号来考虑。

有些授权服务器不接受共享密钥，而要求客户端用私钥签名的 JWT 断言证明自己的身份（RFC 7523 的 `private_key_jwt`），常见于云上工作负载身份联邦：

~~~python
from fastmcp.client.auth import PrivateKeyJWTOAuthProvider, SignedJWTParameters

jwt_params = SignedJWTParameters(
    issuer="my-client-id",
    subject="my-client-id",
    signing_key=private_key_pem,
)

auth = PrivateKeyJWTOAuthProvider(
    client_id="my-client-id",
    assertion_provider=jwt_params.create_assertion_provider(),
)
~~~

断言里的 issuer 和 subject 都是客户端自己，签名私钥只留在客户端侧，授权服务器靠它确认"提出请求的就是这个客户端"，而不需要共享密钥。

如果断言已经由别的身份系统签发，用 `static_assertion_provider` 包一层，或自己写一个 `async def provider(audience: str) -> str` 按需获取。机器对机器认证只对 HTTP 类传输有意义；stdio 场景没有 OAuth 流程可走。

## 6. CIMD 与动态客户端身份

Client ID Metadata Documents 让客户端通过一个 HTTPS 文档描述自己，服务端根据域名验证客户端元数据。它适合不想提前手工注册每个客户端的场景，但要校验：

- 文档必须使用 HTTPS；
- redirect URI 必须与注册信息一致；
- 域名和证书要可信；
- 不要把任意 URL 当成客户端身份。

本质上这是把客户端身份变成一份可校验的文档：服务端按域名和证书判断这份文档是不是真属于那个域名，而不是谁来声明就算数。前两条对应协议要求，后两条是安全判断，缺任何一条都可能让别人冒用客户端身份。

命令行工具：

    fastmcp auth cimd create
    fastmcp auth cimd verify https://client.example.com/.well-known/client.json

第一个命令用来生成文档，第二个用来在接入前先验证一份文档能不能通过。

命令参数以 fastmcp auth --help 和官方 CLI 文档为准。

## 7. 令牌和存储安全

生产环境至少做到：

1. 使用短期 access token 和可撤销的 refresh token；
2. 明确 issuer、audience 和 scopes；
3. 固定并安全保存 JWT signing key；
4. OAuth state、客户端注册和上游 token 使用持久化存储；
5. 对磁盘、Redis 等存储中的敏感 token 做加密；
6. 记录登录、授权拒绝和管理操作，但不记录原始 token；
7. 为多租户工具再次检查资源归属；
8. 不把 token 放进工具结果、日志或模型提示词。

这八条里，前三条管凭据的签发和生命周期，中间三条管它存放在哪里，后两条管使用时的边界。第七条容易被跳过：scope 只说明"这个身份有这类权限"，同一公司里不同部门的数据隔离仍要靠工具内部核对记录归属。

## 8. 客户端和服务端的协商

FastMCP 4 支持现代 sessionless 协议和 legacy handshake 协议。默认 Client 会协商；遇到只支持旧流程的服务器，可以显式选择 legacy 模式。认证失败时先分清：

- 没有发送 Authorization 头；
- token 过期或 audience 不匹配；
- OAuth discovery 地址不对；
- redirect URI 不一致；
- 服务端能验证 token，但授权 scope 不足；
- 服务端在 stdio 模式下根本没有 OAuth 上下文。

前两条看请求本身，中间两条看 OAuth 配置，最后两条分别对应权限层和传输方式。

## 最小实验：做完就能核对

本节不用先申请身份平台账号。使用[天气综合作业](综合作业_天气服务.md)的本机静态令牌演练；需要 Python 3.12+，进入天气项目自己的环境：

```bash
cd 12_FastMCP搭建MCP服务/code/实战项目/01_天气查询
uv sync
uv run python check_assignment.py
```

**预期结果**：无令牌与无效令牌得到 HTTP 401；有效但没有 `weather:read` 的身份看不到 `forecast`，猜名字也无法执行；有权限身份能调用。脚本通过 ASGI 直接递交 HTTP 请求，不请求真实天气、不监听端口；它验证应用的 HTTP 认证路径，不验证代理、TLS 和外部身份平台。

三种情况对应三个不同的拒绝点：身份验证层拒绝的是请求本身；缺 scope 时拒绝的是工具，工具会从目录里消失、猜名字也执行不了；有权限时调用才会真正进入工具。身份验证和授权不是同一层的问题，排查时先确认停在哪一层，再去看对应的配置。

静态令牌只用于课堂。`stdio` 的访问由本机执行环境控制，不能把 HTTP 的 scope 检查直接当成 stdio 的安全保障；细节见[官方授权说明](https://gofastmcp.com/servers/authorization)。

### 三档练习与答案要点

1. **跟做**：查看两个课堂身份的 scope，预测目录差异再运行。答案要点：身份有效不等于拥有每个工具的权限。
2. **理解**：同一身份有读取订单权限，能否读其他公司的订单？答案要点：scope 只是第一层，业务还要核对租户、记录归属和具体操作。
3. **挑战**：为天气工具增加第二种权限，写出允许和拒绝的验收结果。答案要点：拒绝时工具不能执行；不能只把按钮藏起来。

**本节验收**：提交三种身份情况的结果，并解释 HTTP 401 与工具权限不足不是同一层错误。

## 官方页面

- [身份验证](https://gofastmcp.com/servers/auth/authentication)
- [令牌验证](https://gofastmcp.com/servers/auth/token-verification)
- [远程 OAuth](https://gofastmcp.com/servers/auth/remote-oauth)
- [OAuth 代理](https://gofastmcp.com/servers/auth/oauth-proxy)
- [OIDC 代理](https://gofastmcp.com/servers/auth/oidc-proxy)
- [完整 OAuth 服务器](https://gofastmcp.com/servers/auth/full-oauth-server)
- [多个认证来源](https://gofastmcp.com/servers/auth/multi-auth)
- [授权](https://gofastmcp.com/servers/authorization)
- [Bearer Token 认证](https://gofastmcp.com/clients/auth/bearer)
- [机器对机器认证](https://gofastmcp.com/clients/auth/client-credentials)
- [CIMD 认证](https://gofastmcp.com/clients/auth/cimd)
- [OAuth 认证](https://gofastmcp.com/clients/auth/oauth)
