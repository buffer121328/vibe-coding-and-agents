"""组合、生命周期、Context 和中间件示例。

覆盖章节 12.5 到 12.7：lifespan 管理共享资源、mount 组合子服务、
Namespace 转换加前缀、中间件记录耗时、custom_route 提供健康检查。
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import time
import sys

from fastmcp import Context, FastMCP
from fastmcp.server.middleware import Middleware, MiddlewareContext
from fastmcp.server.transforms import Namespace
from starlette.requests import Request
from starlette.responses import PlainTextResponse


class TimingMiddleware(Middleware):
    """记录工具调用耗时，实际项目可接入结构化日志。"""

    async def on_call_tool(self, context: MiddlewareContext, call_next):
        started = time.perf_counter()
        try:
            return await call_next(context)
        finally:
            elapsed = time.perf_counter() - started
            print("工具=", context.message.name, "耗时=", round(elapsed, 3), "秒", file=sys.stderr)


@asynccontextmanager
async def lifespan(server: FastMCP) -> AsyncIterator[dict]:
    """启动时准备共享资源，关闭时清理。

    真实项目里这里换成数据库连接池或 HTTP 客户端，
    工具函数通过 ctx.lifespan_context 取用。
    """
    state = {"service_name": "advanced-demo", "ready": True}
    try:
        yield state
    finally:
        state["ready"] = False


inventory = FastMCP("Inventory")


@inventory.tool
def stock(sku: str) -> dict:
    """查询库存。"""
    return {"sku": sku, "available": 42}


mcp = FastMCP(
    "Advanced Demo",
    lifespan=lifespan,
    middleware=[TimingMiddleware()],
)
# 子服务独立开发、独立测试；挂载时加命名空间，工具名变成 inventory_stock。
# 根服务端再叠一层 api_ 前缀，客户端最终看到 api_inventory_stock 和 api_status。
mcp.mount(inventory, namespace="inventory")
mcp.add_transform(Namespace("api"))


@mcp.tool
async def status(ctx: Context) -> dict:
    """读取生命周期状态。"""
    return dict(ctx.lifespan_context)


@mcp.custom_route("/health", methods=["GET"])
async def health(request: Request) -> PlainTextResponse:
    """给负载均衡器使用的健康检查。"""
    return PlainTextResponse("OK")


if __name__ == "__main__":
    mcp.run()
