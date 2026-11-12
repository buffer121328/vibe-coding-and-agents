"""第十二章：返回 Prefab 可视化组件的 FastMCP 工具。

运行本文件前先安装 apps extra：
    uv sync --extra apps

然后运行：
    uv run fastmcp dev apps s03_app_server.py
"""

from fastmcp import FastMCP
from prefab_ui.app import PrefabApp
from prefab_ui.components import Badge, Column, Heading, Row, Text


mcp = FastMCP("My MCP Server")


@mcp.tool(app=True)
def greet(name: str) -> PrefabApp:
    """用可视化卡片问候某人。"""
    with Column(gap=4, css_class="p-6") as view:
        Heading(f"Hello, {name}!")
        with Row(gap=2, align="center"):
            Text("Status")
            Badge("Greeted", variant="success")

    return PrefabApp(view=view)
