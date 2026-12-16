// @vitest-environment node
// Story 19: every UI color is a theme token, defined for light and dark.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(process.cwd(), 'src/styles/index.css'), 'utf8');
const lightBlock = css.slice(css.indexOf(':root {'), css.indexOf('@media (prefers-color-scheme: dark)'));
const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
const darkBlock = css.slice(darkStart, css.indexOf('/* ---- Reset & base'));
const components = css.slice(css.indexOf('/* ---- Reset & base'));
const names = (block: string) => [...block.matchAll(/(--cp-[a-z0-9-]+):/g)].map((m) => m[1]);

describe('theme tokens (story 19)', () => {
  it('every light token has a dark value', () => {
    const light = names(lightBlock);
    const dark = new Set(names(darkBlock));
    expect(light.length).toBeGreaterThan(30);
    expect(light.filter((n) => !dark.has(n))).toEqual([]);
  });

  it('every token a component uses is defined', () => {
    const defined = new Set(names(lightBlock));
    const used = [...components.matchAll(/var\((--cp-[a-z0-9-]+)\)/g)].map((m) => m[1]);
    expect([...new Set(used)].filter((n) => !defined.has(n))).toEqual([]);
  });

  it('components carry no fixed colors, except the ones meant to be the same in both themes', () => {
    const code = components.replace(/\/\*[\s\S]*?\*\//g, '');
    const hex = [...new Set([...code.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase()))];
    // Expired tag (yellow with near-black text) and Apple systemGray.
    expect(hex.sort()).toEqual(['#202124', '#8e8e93', '#fdd663']);
  });

  it('the page declares both color schemes', () => {
    expect(lightBlock).toContain('color-scheme: light dark');
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('<meta name="color-scheme" content="light dark" />');
  });
});
