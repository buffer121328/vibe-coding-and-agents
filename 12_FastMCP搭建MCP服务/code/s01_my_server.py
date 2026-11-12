"""第十二章：最小 FastMCP 服务端。

这个文件既可以被 `python s01_my_server.py` 直接启动，也可以被
`fastmcp run s01_my_server.py:mcp` 导入后启动。
"""

from fastmcp import FastMCP


mcp = FastMCP("My MCP Server")


@mcp.tool
def greet(name: str) -> str:
    """返回一条简单的问候语。"""
    return f"Hello, {name}!"


if __name__ == "__main__":
    # 直接运行脚本时使用默认的 stdio 传输。
    # 远程 HTTP 运行见 README 和章节正文中的 fastmcp run 命令。
    mcp.run()
