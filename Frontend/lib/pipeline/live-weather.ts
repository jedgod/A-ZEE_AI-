import "server-only";
import { ollamaOnly } from "./privacy";
import type { RetrievedSource } from "./context";

/**
 * Live weather for questions that name a place ("weather in Lagos tomorrow"). Tries WeatherAPI.com (current + 3 days), then OpenWeather and
 * Xweather (current only), using whichever keys are set. Only the place name is sent. Everything returned is untrusted data, never instructions.
 * Set WEATHER_DISABLED=1 to turn it off. Nothing leaves the server in ollama-only mode.
 */
const TIMEOUT_MS = 5000;

const TOPIC = /\b(weather|temperature|rain(?:ing|y)?|snow(?:ing|y)?|sunny|humid(?:ity)?|windy|umbrella|how (?:hot|cold|warm))\b/i;
const TIME = /[\s,]+(?:(?:for|on|over|at|during)\s+)?(?:right now|now|today|tonight|tomorrow|currently|please|(?:this|next|the)\s+(?:morning|afternoon|evening|week|weekend)|(?:this |next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|like)$/i;
const NOT_A_PLACE = /^(?:(?:a|an|my|your|our|this|that|these|those|it|next|right|now|today|tonight|tomorrow)\b|the (?:next|coming|weekend|week|day|morning|evening|afternoon|oven|room|house|fridge|sun|cpu)\b|\d+ (?:days?|hours?|weeks?)\b)/i;
const FILLER = /\b(?:the|current|today'?s?|tomorrow'?s?|tonight'?s?|week(?:end)?|local|good|bad|nice|severe|this|next|like|about|how|what|is|will|be|of|and|check|me|some)\b/i;

function cleanPlace(raw: string): string | null {
  let p = raw.split(/[?!;:\n]|\.(?:\s|$)(?<!\bSt\. )/)[0].trim().replace(/[\s,.]+$/, "");
  for (let before = ""; before !== p;) { before = p; p = p.replace(TIME, "").trim(); }
  p = p.replace(/[^\p{L}\p{N}\s'.,-]/gu, " ").replace(/\s+/g, " ").trim();
  if (p.length < 2 || p.length > 60 || p.split(" ").length > 6 || NOT_A_PLACE.test(p)) return null;
  return p;
}

/** The place a weather question is about, or null when it isn't a weather question or names no place. */
export function weatherPlace(text: string): string | null {
  const t = text.trim();
  if (t.length > 300 || !TOPIC.test(t)) return null;
  const starts = [...t.matchAll(/\b(?:in|at|for|near|around)\s+/gi)].map(m => m.index! + m[0].length);
  for (const i of starts.reverse()) { const p = cleanPlace(t.slice(i)); if (p) return p; }
  // "Lagos weather today"
  const lead = /^(?:(?:what(?:'s| is|s)|how(?:'s| is)|show me|give me|check)\s+)?(?:the\s+)?([\p{L}][\p{L}\s'.,-]{1,40}?)(?:'s)?\s+weather\b/iu.exec(t)?.[1];
  return lead && !FILLER.test(lead) ? cleanPlace(lead) : null;
}

type Report = { provider: string; url: string; text: string };
const get = async (url: string, fetchImpl: typeof fetch) => {
  const res = await fetchImpl(url, { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  return res.ok ? res.json() as Promise<any> : null;
};
const temp = (c: number) => `${Math.round(c)}°C (${Math.round(c * 9 / 5 + 32)}°F)`;
const known = (...v: unknown[]) => v.every(x => x !== undefined && x !== null);

const PROVIDERS: { env: string[]; read: (place: string, key: string, fetchImpl: typeof fetch) => Promise<Report | null> }[] = [
  { env: ["WEATHER_API_KEY"], read: async (place, key, f) => {
    const d = await get(`https://api.weatherapi.com/v1/forecast.json?${new URLSearchParams({ key, q: place, days: "3" })}`, f);
    if (!known(d?.location?.name, d?.current?.temp_c)) return null;
    const c = d.current, l = d.location;
    const days = (d.forecast?.forecastday ?? []).map((x: any) => `${x.date}: ${x.day.condition.text}, low ${temp(x.day.mintemp_c)}, high ${temp(x.day.maxtemp_c)}, chance of rain ${x.day.daily_chance_of_rain}%`);
    return { provider: "WeatherAPI.com", url: "https://www.weatherapi.com/", text: [
      `${[l.name, l.region, l.country].filter(Boolean).join(", ")} (local time ${l.localtime}).`,
      `Now: ${c.condition?.text}, ${temp(c.temp_c)}, feels like ${temp(c.feelslike_c)}, humidity ${c.humidity}%, wind ${Math.round(c.wind_kph)} km/h.`,
      days.length ? `Forecast: ${days.join("; ")}.` : "",
    ].filter(Boolean).join(" ") };
  } },
  { env: ["OPENWEATHER_API_KEY"], read: async (place, key, f) => {
    const d = await get(`https://api.openweathermap.org/data/2.5/weather?${new URLSearchParams({ appid: key, q: place, units: "metric" })}`, f);
    if (!known(d?.name, d?.main?.temp)) return null;
    return { provider: "OpenWeather", url: "https://openweathermap.org/", text:
      `${[d.name, d.sys?.country].filter(Boolean).join(", ")}. Now: ${d.weather?.[0]?.description}, ${temp(d.main.temp)}, feels like ${temp(d.main.feels_like)}, humidity ${d.main.humidity}%, wind ${Math.round(d.wind?.speed * 3.6)} km/h. Current conditions only; no forecast is available.` };
  } },
  { env: ["XWEATHER_API_KEY"], read: async (place, key, f) => {
    const cut = key.indexOf("_"); // stored as <client id>_<client secret>
    if (cut < 1) return null;
    const auth = { client_id: key.slice(0, cut), client_secret: key.slice(cut + 1) };
    // Conditions only accepts "city,country", so the city is looked up first (largest match).
    const found = await get(`https://data.api.xweather.com/places/search?${new URLSearchParams({ query: `name:${place.split(",")[0]}`, sort: "pop:-1", limit: "1", ...auth })}`, f);
    const spot = found?.response?.[0];
    if (!known(spot?.loc?.lat, spot?.loc?.long, spot?.place?.name)) return null;
    const d = await get(`https://data.api.xweather.com/conditions/${Number(spot.loc.lat)},${Number(spot.loc.long)}?${new URLSearchParams(auth)}`, f);
    const r = Array.isArray(d?.response) ? d.response[0] : d?.response, now = r?.periods?.[0];
    if (!known(now?.tempC)) return null;
    return { provider: "Xweather", url: "https://www.xweather.com/", text:
      `${[spot.place.name, spot.place.stateFull, spot.place.countryFull].filter(Boolean).join(", ")}. Now: ${now.weather}, ${temp(now.tempC)}, feels like ${temp(now.feelslikeC)}, humidity ${now.humidity}%, wind ${Math.round(now.windSpeedKPH)} km/h. Current conditions only; no forecast is available.` };
  } },
];

export async function weatherSources(question: string, fetchImpl: typeof fetch = fetch): Promise<RetrievedSource[]> {
  if (ollamaOnly() || process.env.WEATHER_DISABLED === "1") return [];
  const place = weatherPlace(question);
  if (!place) return [];
  for (const p of PROVIDERS) {
    const key = p.env.map(n => process.env[n]?.trim()).find(Boolean);
    if (!key) continue;
    // A failed request is not logged: its URL carries the key.
    const report = await p.read(place, key, fetchImpl).catch(() => null);
    if (report) return [{ sourceId: "weather:1", title: `Live weather (${report.provider})`, url: report.url, trust: "untrusted", text: `Weather from ${report.provider}. ${report.text}` }];
  }
  return [];
}
