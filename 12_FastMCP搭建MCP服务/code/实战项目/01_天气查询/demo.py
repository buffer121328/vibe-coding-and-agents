"""本章新增的简化入口：复用上游客户端，保留两个天气工具。"""
from fastmcp import FastMCP
from forge_mcp_weather.weather.client import OpenMeteoClient

mcp = FastMCP("天气查询 Demo")
client = OpenMeteoClient()

@mcp.tool
async def geocode(city: str):
    """查找城市坐标；重名城市返回候选列表。"""
    return await client.geocode(city, None, 5)

@mcp.tool
async def current_weather(city: str):
    """根据城市查询当前天气，单位为摄氏度和公里每小时。"""
    return await client.get_current_weather(city=city)

if __name__ == "__main__":
    mcp.run()
