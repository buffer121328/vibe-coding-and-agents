"""FastMCP Client 的工具、资源、提示词和回调示例。

先启动一个 HTTP 服务端（例如 s01_my_server.py），再运行本文件。
"""

import asyncio

from fastmcp import Client


async def log_handler(message):
    """接收服务端通过 Context 发回的日志（对应章节 12.5 的 ctx.info）。"""
    print("服务端日志：", message.data)


async def progress_handler(progress, total, message):
    """接收服务端上报的进度（对应章节 12.5 的 ctx.report_progress）。"""
    print("进度：", progress, "/", total, message)


async def main() -> None:
    client = Client(
        "http://localhost:8000/mcp",
        log_handler=log_handler,
        progress_handler=progress_handler,
        timeout=30.0,
    )

    async with client:
        # 一个连接里办多件事：先看目录，再按名字调用。
        tools = await client.list_tools()
        print("工具列表：", [tool.name for tool in tools])

        result = await client.call_tool("greet", {"name": "FastMCP"})
        print("调用结果：", result)

        resources = await client.list_resources()
        print("资源列表：", resources)

        prompts = await client.list_prompts()
        print("提示词列表：", prompts)


if __name__ == "__main__":
    asyncio.run(main())
