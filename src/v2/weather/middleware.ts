import type { MiddlewareHandler } from 'hono';

import { LANGUAGE_MAP, SUPPORTED_LANGUAGES } from '@/v2/weather/constants';

import type { AppEnv } from '@/types';

export const withWeatherLanguage: MiddlewareHandler<AppEnv> = async (c, next) => {
  const allowed = SUPPORTED_LANGUAGES;
  const map = LANGUAGE_MAP;

  let language = c.req.query('language');

  if (!language) {
    language = 'en';
  } else if (map.has(language)) {
    language = map.get(language)!;
  } else if (!allowed.includes(language)) {
    return c.json({ error: 'Unsupported language' }, 400);
  }

  c.set('language', language);
  await next();
};
