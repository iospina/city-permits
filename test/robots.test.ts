// robots.txt blocks SE Ranking's backlink crawler and nobody else.
import { describe, expect, it } from 'vitest';
import handler from '../api/robots';

function robots(): string {
  let body = '';
  const res = {
    setHeader() {},
    status(code: number) {
      expect(code).toBe(200);
      return res;
    },
    send(text: string) {
      body = text;
    },
  };
  handler({ headers: { host: 'citypermits.vercel.app' } } as never, res as never);
  return body;
}

/** Rules that apply to a bot: its own group if it has one, else "*". */
function rulesFor(bot: string): string[] {
  const groups = robots()
    .split('\n\n')
    .map((g) => g.trim().split('\n'))
    .filter((g) => g[0].startsWith('User-agent:'));
  const named = (g: string[]) => g[0].slice('User-agent:'.length).trim().toLowerCase();
  const own = groups.find((g) => named(g) !== '*' && bot.toLowerCase().includes(named(g)));
  return (own ?? groups.find((g) => named(g) === '*')!).slice(1);
}

describe('robots.txt', () => {
  it('blocks SERankingBacklinksBot', () => {
    expect(rulesFor('SERankingBacklinksBot/1.0')).toEqual(['Disallow: /']);
  });

  it.each([
    'Googlebot/2.1', 'GoogleOther', 'AdsBot-Google', 'bingbot/2.0', 'Applebot/0.1', 'DuckDuckBot/1.1', 'ShapBot/0.1.0',
    'OAI-SearchBot/1.0', 'facebookexternalhit/1.1', 'Twitterbot/1.0', 'LinkedInBot/1.0', 'Slackbot-LinkExpanding 1.0',
    'WhatsApp/2.0', 'Discordbot/2.0',
  ])('lets %s in', (bot) => {
    expect(rulesFor(bot)).toEqual(['Allow: /']);
  });

  it('keeps the sitemap', () => {
    expect(robots()).toMatch(/^Sitemap: https:\/\/.+\/sitemap\.xml$/m);
  });
});
