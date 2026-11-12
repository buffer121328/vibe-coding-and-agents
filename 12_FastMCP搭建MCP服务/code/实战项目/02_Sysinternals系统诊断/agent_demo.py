"""把远程 Sysinternals MCP 服务接入 LangChain Agent。

模型配置读本章自己的 `.env`（章级 `code/.env`），不依赖其他章节。
"""

import asyncio
import os
import sys
from pathlib import Path

from fastmcp import Client
from langchain.agents import create_agent

from agent_tools import load_diagnostics_agent_tools

# 本章的模型工厂 model_io.py 和本章的 .env 都在章级 code/ 目录。
# 先把章级目录加进模块搜索路径，后面的 import 才是"本章内部引用"而不是跨章引用。
CHAPTER_CODE_DIR = Path(__file__).resolve().parents[2]
if str(CHAPTER_CODE_DIR) not in sys.path:
    sys.path.insert(0, str(CHAPTER_CODE_DIR))

from model_io import get_chat_model


async def main() -> None:
    endpoint = os.getenv("SYSINTERNALS_MCP_URL", "http://127.0.0.1:11074/mcp")
    async with Client(endpoint) as client:
        tools = await load_diagnostics_agent_tools(client)
        agent = create_agent(
            model=get_chat_model(),
            tools=tools,
            system_prompt=(
                "你是 Windows 系统排障助理。先查看工具目录，再按问题选择最少的诊断工具。"
                "只根据工具返回的数据下结论；涉及写入、删除或联网上传时先征得用户同意。"
            ),
        )
        # 工具是协程实现的（MCP Client 是异步的），所以必须用 ainvoke。
        # 用同步的 invoke 会报 "StructuredTool does not support sync invocation"。
        result = await agent.ainvoke({"messages": [("user", "帮我排查当前电脑是否有异常进程和可疑网络连接。" )]})
        print(result["messages"][-1].content)


if __name__ == "__main__":
    asyncio.run(main())
