import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { weatherPlace, weatherSources } from "@/lib/pipeline/live-weather";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const keys = () => { vi.stubEnv("WEATHER_API_KEY", "k1"); vi.stubEnv("OPENWEATHER_API_KEY", "k2"); vi.stubEnv("XWEATHER_API_KEY", ""); };

describe("live weather", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("finds the place in a weather question", () => {
    expect(weatherPlace("What's the weather in Lagos today?")).toBe("Lagos");
    expect(weatherPlace("will it rain in New York this weekend")).toBe("New York");
    expect(weatherPlace("temperature in St. Louis, MO right now")).toBe("St. Louis, MO");
    expect(weatherPlace("weather for tomorrow in Abuja")).toBe("Abuja");
    expect(weatherPlace("how cold is it in Paris for the weekend?")).toBe("Paris");
    expect(weatherPlace("Lagos weather today")).toBe("Lagos");
  });

  it("ignores questions with no place or no weather", () => {
    for (const q of ["what's the weather", "what is the weather today?", "sales forecast for Q3", "what temperature should the oven be in my recipe", "explain how trains work in Japan"])
      expect(weatherPlace(q), q).toBeNull();
  });

  it("returns one untrusted weather source from the first provider", async () => {
    keys();
    const f = vi.fn().mockResolvedValue(json({ location: { name: "Lagos", country: "Nigeria", localtime: "2026-12-15 09:00" }, current: { temp_c: 30, feelslike_c: 34, humidity: 70, wind_kph: 12, condition: { text: "Sunny" } } }));
    const out = await weatherSources("weather in Lagos", f as unknown as typeof fetch);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ sourceId: "weather:1", trust: "untrusted" });
    expect(out[0].text).toContain("30°C (86°F)");
    expect(out[0].text).not.toContain("k1");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("falls back to the next provider, and gives nothing when all fail", async () => {
    keys();
    const f = vi.fn()
      .mockResolvedValueOnce(json({}, 403))
      .mockResolvedValueOnce(json({ name: "Lagos", sys: { country: "NG" }, main: { temp: 29, feels_like: 33, humidity: 75 }, wind: { speed: 3 }, weather: [{ description: "haze" }] }));
    const out = await weatherSources("weather in Lagos", f as unknown as typeof fetch);
    expect(out[0].title).toBe("Live weather (OpenWeather)");
    expect(await weatherSources("weather in Lagos", (async () => { throw new Error("x"); }) as unknown as typeof fetch)).toEqual([]);
  });

  it("sends nothing in ollama-only mode", async () => {
    keys(); vi.stubEnv("AZ_PROVIDER_MODE", "ollama-only");
    const f = vi.fn();
    expect(await weatherSources("weather in Lagos", f as unknown as typeof fetch)).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });
});
