"""从一个最小 OpenAPI 规范生成 MCP 服务。

对应章节 12.15。真实项目中把 OPENAPI_SPEC 换成读入的 openapi.json，
并把 base_url、认证头放进环境变量。

注意：FastMCP 4 的 HTTP 栈基于 httpx2，from_openapi 的 client
必须传 httpx2.AsyncClient；继续传旧的 httpx.AsyncClient 会收到弃用警告。
"""

import os

import httpx2 as httpx
from fastmcp import FastMCP

OPENAPI_SPEC = {
    "openapi": "3.0.0",
    "info": {"title": "Example API", "version": "1.0.0"},
    "paths": {
        "/health": {
            "get": {
                "operationId": "health",
                "summary": "读取服务状态",
                "responses": {"200": {"description": "OK"}},
            }
        }
    },
}

# 默认每个 endpoint 生成一个工具；生产环境可用 RouteMap
# 把 GET 变成 Resource、把写操作留在 Tool，并排除内部接口。
base_url = os.environ.get("UPSTREAM_API_URL", "https://api.example.com")
http_client = httpx.AsyncClient(base_url=base_url)
mcp = FastMCP.from_openapi(
    openapi_spec=OPENAPI_SPEC,
    client=http_client,
    name="OpenAPI Bridge",
)

if __name__ == "__main__":
    mcp.run()
