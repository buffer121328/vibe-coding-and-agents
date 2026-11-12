"""把天气 MCP 工具接进 LangChain Agent。

模型配置读本章自己的 `.env`（章级 `code/.env`），不依赖其他章节。
"""

import asyncio
import sys
from pathlib import Path

from fastmcp import Client
from langchain.agents import create_agent

from agent_tools import load_weather_agent_tools
from demo import mcp

# 本章的模型工厂 model_io.py 和本章的 .env 都在章级 code/ 目录。
# 先把章级目录加进模块搜索路径，后面的 import 才是"本章内部引用"而不是跨章引用。
CHAPTER_CODE_DIR = Path(__file__).resolve().parents[2]
if str(CHAPTER_CODE_DIR) not in sys.path:
    sys.path.insert(0, str(CHAPTER_CODE_DIR))

from model_io import get_chat_model  # noqa: E402


async def main() -> None:
    async with Client(mcp) as client:
        tools = await load_weather_agent_tools(client)
        agent = create_agent(
            model=get_chat_model(),
            tools=tools,
            system_prompt=(
                "你是旅行助理。天气问题必须调用 MCP 工具；先用 mcp_geocode 处理重名城市，"
                "再调用 mcp_current_weather。不要编造天气。"
            ),
        )
        # 工具是协程实现的（MCP Client 是异步的），所以必须用 ainvoke。
        # 用同步的 invoke 会报 "StructuredTool does not support sync invocation"。
        result = await agent.ainvoke({"messages": [("user", "我明天去柏林，天气如何？需要带伞吗？")]})
        print(result["messages"][-1].content)


if __name__ == "__main__":
    asyncio.run(main())
