"""调用 HTTP FastMCP 服务端的最小客户端。"""

import asyncio

from fastmcp import Client


client = Client("http://localhost:8000/mcp")


async def call_tool(name: str) -> None:
    """连接服务端并调用 greet 工具。"""
    async with client:
        result = await client.call_tool("greet", {"name": name})
        print(result)


if __name__ == "__main__":
    asyncio.run(call_tool("Ford"))
