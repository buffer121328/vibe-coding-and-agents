"""认证和授权骨架。

对应章节 12.8。开发时可以先只使用 require_scopes 和 AuthMiddleware；
生产环境把 JWTVerifier 的参数放进环境变量或平台 Secret，并配置 HTTPS。

注意：工具被 auth 隐藏后，不带 token 运行 fastmcp inspect 会看到
0 个工具——这是组件级授权的预期行为，不是注册失败。
"""

import os

from fastmcp import FastMCP
from fastmcp.server.auth import AuthContext, require_scopes
from fastmcp.server.auth.providers.jwt import JWTVerifier
from fastmcp.server.middleware import AuthMiddleware


def premium_user(ctx: AuthContext) -> bool:
    """按 token claim 判断套餐；真正的判断逻辑可换成查外部权限服务。"""
    return bool(ctx.token and ctx.token.claims.get("plan") == "premium")


# JWTVerifier 校验签名、issuer、audience 和 scope；JWKS 地址换成你自己的。
auth = JWTVerifier(
    jwks_uri=os.environ.get(
        "MCP_JWKS_URI",
        "https://auth.example.com/.well-known/jwks.json",
    ),
    issuer=os.environ.get("MCP_TOKEN_ISSUER", "https://auth.example.com"),
    audience=os.environ.get("MCP_TOKEN_AUDIENCE", "fastmcp-demo"),
    required_scopes=["mcp:read"],
)

mcp = FastMCP(
    "Auth Demo",
    auth=auth,
    # AuthMiddleware 对全部组件统一施加 scope 要求。
    middleware=[AuthMiddleware(auth=require_scopes("mcp:read"))],
)


@mcp.tool(auth=require_scopes("mcp:write"))
def write_note(note: str) -> dict:
    """需要 mcp:write scope 的写操作。"""
    return {"saved": True, "note": note}


@mcp.tool(auth=premium_user)
def premium_report() -> dict:
    """需要 token 中 plan=premium。"""
    return {"report": "premium"}


if __name__ == "__main__":
    mcp.run(transport="http")
