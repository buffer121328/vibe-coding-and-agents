"""把 Sysinternals MCP 的工具目录接给 LangChain Agent。"""

from __future__ import annotations

from typing import Any

from fastmcp import Client


async def load_diagnostics_agent_tools(client: Client) -> list[Any]:
    """动态发现服务端工具，避免 Agent 适配层维护一份重复清单。"""
    try:
        from langchain_core.tools import StructuredTool
    except ImportError as exc:
        raise RuntimeError(
            "需要先安装 Agent 依赖：uv sync --group agent"
        ) from exc

    tools = []
    for spec in await client.list_tools():
        async def call(arguments: dict[str, Any], name=spec.name) -> Any:
            return (await client.call_tool(name, arguments)).data

        tools.append(
            StructuredTool.from_function(
                coroutine=call,
                name=f"sysinternals_{spec.name}",
                description=spec.description or f"调用系统诊断工具 {spec.name}",
            )
        )
    return tools
