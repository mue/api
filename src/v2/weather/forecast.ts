export interface ForecastResult {
  list: {
    dt: number;
    main: { temp_min: number; temp_max: number };
    weather: { icon: string; description: string }[];
    pop?: number;
  }[];
  city: { timezone: number };
}

export interface ForecastDay {
  date: string;
  icon: string;
  description: string;
  temp_min: number;
  temp_max: number;
  rain_chance: number;
}

// OpenWeather answers with 120 hours, which always holds this many whole days after today.
const DAYS = 4;
const MIDDAY = 12;

// Sums up the 3-hour steps into one entry per day, by the calendar of the place itself.
export function comingDays({ list, city }: ForecastResult, now: number): ForecastDay[] {
  const localTime = (seconds: number) => new Date((seconds + city.timezone) * 1000);
  const dateOf = (seconds: number) => localTime(seconds).toISOString().slice(0, 10);
  const fromMidday = (seconds: number) => Math.abs(localTime(seconds).getUTCHours() - MIDDAY);

  const today = dateOf(now / 1000);
  const dates = [...new Set(list.map(({ dt }) => dateOf(dt)))];

  return dates
    .filter((date) => date > today)
    .slice(0, DAYS)
    .map((date) => {
      const steps = list.filter(({ dt }) => dateOf(dt) === date);
      const midday = steps.reduce((best, step) =>
        fromMidday(step.dt) < fromMidday(best.dt) ? step : best,
      );
      const { icon, description } = midday.weather[0]!;

      return {
        date,
        icon: icon.replace('n', 'd'),
        description,
        temp_min: Math.min(...steps.map(({ main }) => main.temp_min)),
        temp_max: Math.max(...steps.map(({ main }) => main.temp_max)),
        rain_chance: Math.max(...steps.map(({ pop = 0 }) => pop)),
      };
    });
}
