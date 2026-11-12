"""先验证目录，再按需调用真实天气 API。"""
import asyncio
import sys
from fastmcp import Client
from demo import mcp

async def main():
    async with Client(mcp) as client:
        names = {tool.name for tool in await client.list_tools()}
        assert names == {"geocode", "current_weather"}
        print("工具目录验证通过：", sorted(names))
        if "--live" in sys.argv:
            result = await client.call_tool("current_weather", {"city": "Berlin"})
            assert not result.is_error
            print(result.data)

asyncio.run(main())
