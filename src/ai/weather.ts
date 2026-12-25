/**
 * Zero-API-key live weather & farming advisory client using Open-Meteo HTTPS API.
 *
 * Security & reliability guarantees:
 *  - Fixed HTTPS host (api.open-meteo.com) with allowlisted Ghana city coordinates.
 *  - 10-minute TTL cache, 4.5s abort timeout, HTTPS redirect check.
 *  - Honest offline message if unreachable — never fabricates weather readings.
 */

import { normalizeText } from "./nlp.js";

export interface WeatherForecast {
  online: boolean;
  cached: boolean;
  city: string;
  temperatureC?: number;
  humidityPercent?: number;
  precipitationMm?: number;
  windSpeedKmh?: number;
  condition?: string;
  rainChanceNextDay?: number;
  highC?: number;
  lowC?: number;
  advisories: string[];
  spokenSummary: string;
  fetchedAt: string;
}

export interface GhanaCityCoord {
  name: string;
  lat: number;
  lon: number;
}

export const GHANA_CITIES: Record<string, GhanaCityCoord> = {
  accra: { name: "Accra", lat: 5.6037, lon: -0.187 },
  tema: { name: "Tema", lat: 5.6698, lon: -0.0166 },
  kasoa: { name: "Kasoa", lat: 5.5345, lon: -0.4168 },
  kumasi: { name: "Kumasi", lat: 6.6885, lon: -1.6244 },
  tamale: { name: "Tamale", lat: 9.4034, lon: -0.8424 },
  takoradi: { name: "Takoradi", lat: 4.8845, lon: -1.7554 },
  sekondi: { name: "Sekondi", lat: 4.934, lon: -1.7137 },
  "cape coast": { name: "Cape Coast", lat: 5.1053, lon: -1.2466 },
  sunyani: { name: "Sunyani", lat: 7.3349, lon: -2.3123 },
  techiman: { name: "Techiman", lat: 7.5862, lon: -1.9394 },
  kintampo: { name: "Kintampo", lat: 8.0563, lon: -1.7306 },
  ejura: { name: "Ejura", lat: 7.3856, lon: -1.3562 },
  ho: { name: "Ho", lat: 6.6111, lon: 0.4703 },
  koforidua: { name: "Koforidua", lat: 6.0941, lon: -0.2591 },
  nkawkaw: { name: "Nkawkaw", lat: 6.5512, lon: -0.7662 },
  oda: { name: "Akim Oda", lat: 5.9267, lon: -0.9858 },
  bolgatanga: { name: "Bolgatanga", lat: 10.7856, lon: -0.8514 },
  bawku: { name: "Bawku", lat: 11.0616, lon: -0.2417 },
  wa: { name: "Wa", lat: 10.0601, lon: -2.5099 },
  tarkwa: { name: "Tarkwa", lat: 5.3038, lon: -1.9896 },
  winneba: { name: "Winneba", lat: 5.3511, lon: -0.6231 },
  obuasi: { name: "Obuasi", lat: 6.2023, lon: -1.6679 },
};

const WEATHER_CODE_LABELS: Record<number, string> = {
  0: "clear sky",
  1: "mostly clear",
  2: "partly cloudy",
  3: "cloudy",
  45: "foggy",
  48: "misty",
  51: "light drizzle",
  53: "drizzle",
  55: "heavy drizzle",
  61: "light rain",
  63: "moderate rain",
  65: "heavy rain",
  80: "rain showers",
  81: "moderate showers",
  82: "heavy showers",
  95: "thunderstorm",
};

const CACHE_TTL_MS = 10 * 60 * 1000;
const weatherCache = new Map<string, { data: WeatherForecast; at: number }>();

export function resolveGhanaCity(input?: string): GhanaCityCoord | null {
  if (!input) return null;
  const folded = normalizeText(input, true);
  for (const [key, coord] of Object.entries(GHANA_CITIES)) {
    if (key.length <= 2) {
      if (new RegExp(`\\b${key}\\b`, "i").test(folded)) return coord;
    } else if (folded.includes(key)) {
      return coord;
    }
  }
  return null;
}

export async function fetchGhanaWeather(
  cityQuery?: string,
  language = "en-GH",
): Promise<WeatherForecast> {
  const isTwi = language === "tw";
  const city = resolveGhanaCity(cityQuery) ?? GHANA_CITIES.accra;
  const cacheKey = `${city.name.toLowerCase()}:${language}`;
  const hit = weatherCache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return { ...hit.data, cached: true };
  }

  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(city.lat));
  url.searchParams.set("longitude", String(city.lon));
  url.searchParams.set(
    "current",
    "temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,weather_code",
  );
  url.searchParams.set(
    "daily",
    "temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max",
  );
  url.searchParams.set("forecast_days", "2");
  url.searchParams.set("timezone", "Africa/Accra");

  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      headers: { "User-Agent": "KofiLocalAI/1.0 (Weather)" },
      signal: AbortSignal.timeout(4500),
      redirect: "follow",
    });
    if (!res.ok || !res.url.startsWith("https://api.open-meteo.com/")) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        precipitation?: number;
        wind_speed_10m?: number;
        weather_code?: number;
      };
      daily?: {
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
        precipitation_sum?: number[];
      };
    };

    const temp = json.current?.temperature_2m;
    const humidity = json.current?.relative_humidity_2m;
    const precip = json.current?.precipitation ?? 0;
    const wind = json.current?.wind_speed_10m ?? 0;
    const code = json.current?.weather_code ?? 0;
    const condition = WEATHER_CODE_LABELS[code] || "mixed conditions";
    const highC = json.daily?.temperature_2m_max?.[0];
    const lowC = json.daily?.temperature_2m_min?.[0];
    const rainChance = json.daily?.precipitation_probability_max?.[0] ?? 0;

    const advisories: string[] = [];
    if (rainChance >= 60 || precip > 0.5) {
      advisories.push(
        "Avoid spraying fertilizer or pesticide right now — rain may wash it off.",
      );
      advisories.push("Cover harvested grain or drying cocoa to protect from rain.");
    } else if (wind >= 18) {
      advisories.push("Wind is strong — hold off on foliar spraying to avoid drift.");
    } else {
      advisories.push("Good window for field inspection, weeding, or early-morning spraying.");
    }
    if ((humidity ?? 0) >= 85 && rainChance < 50) {
      advisories.push("High humidity: watch tomato/cocoa leaves for fungal blight and dry produce well.");
    }
    if ((highC ?? 0) >= 34 && rainChance < 30) {
      advisories.push("Hot and dry day: water seedlings early morning or late afternoon and mulch soil.");
    }

    const spokenSummary = isTwi
      ? `Wiem tebea wɔ ${city.name}: ${condition}, ${temp ?? "?"}°C, humidity ${humidity ?? "?"}%, osu chance ${rainChance}%, mframa ${wind} km/h. Afutuo: ${advisories[0]}`
      : `Weather in ${city.name}: ${condition}, ${temp ?? "?"}°C (high ${highC ?? "?"}°C, low ${lowC ?? "?"}°C), humidity ${humidity ?? "?"}%, rain chance ${rainChance}%, wind ${wind} km/h. Tip: ${advisories[0]}`;

    const forecast: WeatherForecast = {
      online: true,
      cached: false,
      city: city.name,
      temperatureC: temp,
      humidityPercent: humidity,
      precipitationMm: precip,
      windSpeedKmh: wind,
      condition,
      rainChanceNextDay: rainChance,
      highC,
      lowC,
      advisories,
      spokenSummary,
      fetchedAt: new Date().toISOString(),
    };
    weatherCache.set(cacheKey, { data: forecast, at: Date.now() });
    return forecast;
  } catch {
    return {
      online: false,
      cached: false,
      city: city.name,
      advisories: [],
      spokenSummary: isTwi
        ? `Seesei menntumi nnya live weather mma ${city.name}. Sɛ network ba a, san bisa me.`
        : `I could not reach the live weather service for ${city.name} right now, so I will not guess. Try again when online.`,
      fetchedAt: new Date().toISOString(),
    };
  }
}
