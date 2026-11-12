"""只检查 MCP 工具目录，不执行 Windows 二进制。"""

import asyncio

from fastmcp import Client

from sysinternals_mcp.server import app


async def main() -> None:
    async with Client(app) as client:
        tools = await client.list_tools()
    names = [tool.name for tool in tools]
    assert len(names) >= 12, names
    print(f"工具目录验证通过：{len(names)} 个工具")
    print("、".join(names))


if __name__ == "__main__":
    asyncio.run(main())
