import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { remToPx, stripRegisteredProperties } from './content-css';

// Shaped like the Tailwind v4 output of globals.css.
const TAILWIND_CSS = [
  '/*! tailwindcss v4 */',
  '@layer properties{@supports (((-webkit-hyphens:none)) and (not (margin-trim:inline))) or ((-moz-orient:inline) and (not (color:rgb(from red r g b)))){*,:before,:after,::backdrop{--tw-translate-x:0;--tw-shadow:0 0 #0000;--tw-ring-offset-width:0px;--tw-rotate-x:initial}}}',
  '@layer theme,base,components,utilities;',
  '@layer base{img{display:block}}',
  '@layer utilities{.slide-in{--tw-translate-x:.5rem;translate:var(--tw-translate-x) var(--tw-translate-y)}}',
  '@property --tw-translate-x{syntax:"*";inherits:false;initial-value:0}',
  '@property --tw-shadow{syntax:"*";inherits:false;initial-value:0 0 #0000}',
  '@property --tw-ring-offset-width{syntax:"<length>";inherits:false;initial-value:0}',
  '@property --tw-rotate-x{syntax:"*";inherits:false}',
].join('\n');

describe('stripRegisteredProperties', () => {
  it('removes every @property rule', () => {
    expect(TAILWIND_CSS).toMatch(/@property\b/);
    expect(stripRegisteredProperties(TAILWIND_CSS)).not.toMatch(/@property\b/);
  });

  it('keeps the defaults, outside of any @supports', () => {
    const css = stripRegisteredProperties(TAILWIND_CSS);

    expect(css).not.toContain('@supports');
    expect(css).toContain(
      '@layer properties{*,:before,:after,::backdrop{--tw-translate-x:0;--tw-shadow:0 0 #0000;--tw-ring-offset-width:0px;--tw-rotate-x:initial}}',
    );
  });

  it('leaves the other rules alone', () => {
    const css = stripRegisteredProperties(TAILWIND_CSS);

    expect(css).toContain('@layer theme,base,components,utilities;');
    expect(css).toContain('@layer base{img{display:block}}');
    expect(css).toContain(
      '.slide-in{--tw-translate-x:.5rem;translate:var(--tw-translate-x) var(--tw-translate-y)}',
    );
  });

  it('handles CSS that is not minified', () => {
    const css = stripRegisteredProperties(`
      @layer properties {
        @supports (-moz-orient: inline) {
          *, :before { --tw-shadow: 0 0 #0000; }
        }
      }
      @property --tw-shadow {
        syntax: "*";
        inherits: false;
        initial-value: 0 0 #0000;
      }
    `);

    expect(css).not.toMatch(/@property\b|@supports/);
    expect(css).toContain('--tw-shadow: 0 0 #0000;');
  });

  it('returns CSS without @property rules unchanged', () => {
    const css = '@layer base{body{margin:0}}';

    expect(stripRegisteredProperties(css)).toBe(css);
  });

  it('refuses to drop a property that has no default', () => {
    const css =
      '@layer properties{@supports (a:b){*{--tw-a:0}}}@property --tw-a{syntax:"*";inherits:false}@property --tw-b{syntax:"*";inherits:false}';

    expect(() => stripRegisteredProperties(css)).toThrow('--tw-b');
  });

  it('refuses to drop properties when there are no defaults at all', () => {
    const css = '@property --tw-a{syntax:"*";inherits:false}';

    expect(() => stripRegisteredProperties(css)).toThrow('@layer properties');
  });
});

describe('remToPx', () => {
  it.each([
    ['a{font-size:1rem}', 'a{font-size:16px}'],
    ['a{--spacing:.25rem;--radius:0.65rem}', 'a{--spacing:4px;--radius:10.4px}'],
    ['a{margin:-1rem -.5rem +2rem 0rem}', 'a{margin:-16px -8px +32px 0px}'],
    [
      'a{width:calc(var(--w) + 1rem + 2px);top:calc(-1*(1rem - .125rem))}',
      'a{width:calc(var(--w) + 16px + 2px);top:calc(-1*(16px - 2px))}',
    ],
    ['a{width:1REM;height:1e1rem}', 'a{width:16px;height:160px}'],
    ['@media (min-width:40rem){a{top:0}}', '@media (min-width:640px){a{top:0}}'],
    ['@container (width>=24rem){a{top:0}}', '@container (width>=384px){a{top:0}}'],
  ])('%s', (css, expected) => {
    expect(remToPx(css)).toBe(expected);
  });

  it('changes the value of an arbitrary class, not its name', () => {
    expect(remToPx('.mt-\\[0\\.45rem\\]{margin-top:.45rem}')).toBe(
      '.mt-\\[0\\.45rem\\]{margin-top:7.2px}',
    );
    expect(remToPx('.w-\\[calc\\(var\\(--w\\)\\+1rem\\)\\]{width:1rem}')).toBe(
      '.w-\\[calc\\(var\\(--w\\)\\+1rem\\)\\]{width:16px}',
    );
  });

  it.each([
    'a{width:10px;height:2em;margin:1remx;top:var(--gap-1rem)}',
    '.a1rem,.a-1rem,#x1rem,.\\31 5rem{color:#123}',
    'a{content:"1rem \\" 2rem";quotes:\'1rem\'}',
    'a{background:url(img/1rem.png) url( a\\)1rem.png ) url("1rem.png")}',
    '/* 1rem */a{top:0}',
  ])('leaves %s alone', (css) => {
    expect(remToPx(css)).toBe(css);
  });
});

// WXT appends the @property rules of the content stylesheet to the <head> of
// every page the extension runs on. Run `pnpm build` first; skipped without a
// build.
const builtContentCss = resolve(
  process.cwd(),
  '.output/chrome-mv3/content-scripts/content.css',
);

describe('built content script stylesheet', () => {
  it.skipIf(!existsSync(builtContentCss))(
    'registers no custom property in the page',
    () => {
      const css = readFileSync(builtContentCss, 'utf8');

      // Booleans, so a failure does not print the whole stylesheet.
      expect(css.match(/@property\b/g)?.length ?? 0).toBe(0);
      // The defaults the in-page UI relies on are still there.
      expect(/@layer properties\{\*,:before,:after,::backdrop\{/.test(css)).toBe(
        true,
      );
    },
  );

  it.skipIf(!existsSync(builtContentCss))('has no length in rem', () => {
    const css = readFileSync(builtContentCss, 'utf8');

    expect(remToPx(css) === css).toBe(true);
  });
});
