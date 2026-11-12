"""综合作业参考答案：预报、输入校验、上游错误与 HTTP 权限。

静态令牌只供本机课堂演练。部署到真实环境前，按 12.8 替换身份提供方。
"""

from typing import Annotated, Literal

import httpx
from fastmcp import FastMCP
from fastmcp.exceptions import ToolError
from fastmcp.server.auth import StaticTokenVerifier, require_scopes
from pydantic import BaseModel, Field

from forge_mcp_weather.weather.client import (
    LocationNotFoundError,
    OpenMeteoClient,
    WeatherError,
)
from forge_mcp_weather.weather.models import CurrentWeather, Forecast, Location

City = Annotated[str, Field(min_length=1, max_length=100)]
Days = Annotated[int, Field(ge=1, le=7)]


class ForecastResult(BaseModel):
    """明确告诉使用方：这是预测数据，不是当前观测。"""

    kind: Literal["forecast"] = "forecast"
    source: Literal["Open-Meteo"] = "Open-Meteo"
    forecast: Forecast


def clean_city(city: str) -> str:
    """长度校验之后，再处理全是空格的输入。"""
    city = city.strip()
    if not city:
        raise ToolError("城市名不能为空")
    return city


def build_server(weather: OpenMeteoClient | None = None) -> FastMCP:
    """允许验收脚本替换天气客户端，不必等待真实网络发生故障。"""
    weather = weather if weather is not None else OpenMeteoClient(timeout=5.0)
    auth = StaticTokenVerifier(
        tokens={
            "classroom-reader": {
                "client_id": "reader",
                "scopes": ["weather:read"],
            },
            "classroom-guest": {"client_id": "guest", "scopes": []},
        }
    )
    server = FastMCP(
        "天气综合作业",
        auth=auth,
        strict_input_validation=True,
        mask_error_details=True,
    )

    @server.tool
    async def geocode(city: City) -> list[Location]:
        """查询城市候选坐标；重名城市应先确认位置。"""
        return await weather.geocode(clean_city(city), None, 5)

    @server.tool
    async def current_weather(city: City) -> CurrentWeather:
        """查询当前天气观测；它与未来天气预报是两种数据。"""
        return await weather.get_current_weather(city=clean_city(city))

    @server.tool(auth=require_scopes("weather:read"))
    async def forecast(city: City, days: Days = 3) -> ForecastResult:
        """查询未来 1～7 天预报，需要 weather:read 权限；不保证预测成真。"""
        city = clean_city(city)
        try:
            data = await weather.get_forecast(city=city, days=days)
        except LocationNotFoundError as exc:
            raise ToolError("未找到城市，请先查询候选坐标") from exc
        except httpx.TimeoutException as exc:
            raise ToolError("天气上游超时，请稍后重试") from exc
        except (httpx.HTTPError, WeatherError) as exc:
            # 不把上游原始响应、地址或凭据直接交给使用方。
            raise ToolError("天气上游暂不可用，请稍后重试") from exc
        return ForecastResult(forecast=data)

    return server


mcp = build_server()

if __name__ == "__main__":
    # HTTP 默认仅监听本机；stdio 不走上述 OAuth 认证与组件授权。
    mcp.run(transport="http", host="127.0.0.1", port=8000)
