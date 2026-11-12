"""把天气 MCP 的两个工具包装成 Agent 易于调用的 LangChain 工具。"""

from __future__ import annotations

from typing import Any

from fastmcp import Client


async def load_weather_agent_tools(client: Client) -> list[Any]:
    """保留 ``city: str`` 参数，让模型看到清楚的工具输入格式。"""
    try:
        from langchain_core.tools import StructuredTool
    except ImportError as exc:
        raise RuntimeError(
            "需要在 LangChain 项目环境安装 langchain-core，才能把 MCP 工具交给 Agent。"
        ) from exc

    async def geocode(city: str) -> Any:
        return (await client.call_tool("geocode", {"city": city})).data

    async def current_weather(city: str) -> Any:
        return (await client.call_tool("current_weather", {"city": city})).data

    return [
        StructuredTool.from_function(
            coroutine=geocode,
            name="mcp_geocode",
            description="把城市名转换为候选地点和经纬度；天气查询前可先调用它。",
        ),
        StructuredTool.from_function(
            coroutine=current_weather,
            name="mcp_current_weather",
            description="查询指定城市的当前天气，参数 city 是城市英文名或常用名称。",
        ),
    ]
