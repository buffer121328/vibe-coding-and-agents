"""离线验收综合作业；不请求真实天气，也不启动监听端口。

ASGI HTTP 请求验证工具合同、认证与授权。
ASGI 是 Web 应用的调用接口，此处直接把 HTTP 请求递给应用。
"""

import asyncio

import httpx

from assignment_server import build_server
from forge_mcp_weather.weather.client import APIError, LocationNotFoundError, OpenMeteoClient
from forge_mcp_weather.weather.models import DailyForecast, Forecast, WeatherUnits


class FakeWeather(OpenMeteoClient):
    """替身气象站：稳定返回样本，并按测试要求制造故障。"""

    def __init__(self):
        super().__init__()
        self.calls = 0
        self.failure = None

    async def get_forecast(self, *, city, days):
        self.calls += 1
        if self.failure is not None:
            raise self.failure
        daily = [
            DailyForecast(
                date=f"2026-10-{8 + index:02d}",
                temperature_max=20.0,
                temperature_min=10.0,
                feels_like_max=20.0,
                feels_like_min=10.0,
                precipitation_sum=0.0,
                precipitation_probability=10,
                weather_code=0,
                weather_description="晴，离线测试样本",
                sunrise="07:00",
                sunset="18:00",
                wind_speed_max=12.0,
            )
            for index in range(days)
        ]
        return Forecast(
            location=city,
            coordinates=(52.52, 13.405),
            timezone="Europe/Berlin",
            units=WeatherUnits(
                temperature="°C", wind_speed="km/h", pressure="hPa", precipitation="mm"
            ),
            daily=daily,
        )


def message(method, arguments=None):
    params = {
        "_meta": {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": {"name": "assignment-check", "version": "1"},
            "io.modelcontextprotocol/clientCapabilities": {},
        }
    }
    if method == "tools/call":
        params.update(
            name="forecast",
            arguments=arguments if arguments is not None else {"city": "Berlin", "days": 2},
        )
    return {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}


def failed(body):
    return "error" in body or body.get("result", {}).get("isError") is True


async def check_contract(send, weather):
    response = await send("tools/list")
    assert response.status_code == 200
    tools = {tool["name"]: tool for tool in response.json()["result"]["tools"]}
    assert set(tools) == {"geocode", "current_weather", "forecast"}
    days = tools["forecast"]["inputSchema"]["properties"]["days"]
    assert days["minimum"] == 1 and days["maximum"] == 7
    print("通过：工具目录与天数合同")

    for count in (1, 7):
        response = await send("tools/call", arguments={"city": " Berlin ", "days": count})
        body = response.json()
        assert not failed(body)
        data = body["result"]["structuredContent"]
        assert data["kind"] == "forecast"
        assert data["forecast"]["location"] == "Berlin"
        assert len(data["forecast"]["daily"]) == count
    print("通过：正常查询、边界天数与预测标记")

    for arguments in (
        {"city": "Berlin", "days": 0},
        {"city": "Berlin", "days": 8},
        {"city": "Berlin", "days": "3"},
        {"city": ""},
        {"city": "   "},
        {"days": 3},
    ):
        before = weather.calls
        response = await send("tools/call", arguments=arguments)
        assert failed(response.json())
        assert weather.calls == before, "非法输入不应请求天气上游"
    print("通过：非法参数被拒绝，上游未被调用")

    for failure, expected in (
        (httpx.ReadTimeout("模拟超时"), "天气上游超时"),
        (LocationNotFoundError("模拟城市不存在"), "未找到城市"),
        (APIError("模拟内部敏感响应"), "天气上游暂不可用"),
    ):
        weather.failure = failure
        response = await send("tools/call", arguments={"city": "Berlin"})
        body = response.json()
        text = " ".join(item.get("text", "") for item in body.get("result", {}).get("content", []))
        assert failed(body) and expected in text
        assert "模拟内部敏感响应" not in text
    weather.failure = None
    print("通过：超时、城市不存在与上游错误均返回明确失败")


async def check_http(server, weather):
    app = server.http_app(json_response=True)
    async with app.lifespan(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://classroom.local"
        ) as client:
            async def send(method, token="classroom-reader", arguments=None):
                headers = {
                    "Accept": "application/json, text/event-stream",
                    "MCP-Protocol-Version": "2026-07-28",
                    "Mcp-Method": method,
                }
                if method == "tools/call":
                    headers["Mcp-Name"] = "forecast"
                if token is not None:
                    headers["Authorization"] = f"Bearer {token}"
                return await client.post("/mcp", headers=headers, json=message(method, arguments))

            await check_contract(send, weather)

            before = weather.calls
            for token in (None, "invalid-classroom-token"):
                response = await send("tools/call", token)
                assert response.status_code == 401
            assert weather.calls == before
            print("通过：HTTP 无令牌与无效令牌均被拒绝")

            response = await send("tools/list", "classroom-guest")
            assert response.status_code == 200
            assert "forecast" not in {tool["name"] for tool in response.json()["result"]["tools"]}
            response = await send("tools/call", "classroom-guest")
            body = response.json()
            assert "error" in body or body.get("result", {}).get("isError") is True
            assert weather.calls == before
            print("通过：缺少 scope 时目录隐藏，猜工具名也无法执行")

            response = await send("tools/call", "classroom-reader")
            body = response.json()
            assert response.status_code == 200 and "error" not in body
            assert not body["result"].get("isError", False)
            assert body["result"]["structuredContent"]["kind"] == "forecast"
            assert weather.calls == before + 1
            print("通过：有权限的 HTTP 调用获得结构化预报")


async def main():
    weather = FakeWeather()
    server = build_server(weather)
    await check_http(server, weather)
    print("综合作业离线验收通过；真实网络、代理与宿主仍需单独验证。")


if __name__ == "__main__":
    asyncio.run(main())
