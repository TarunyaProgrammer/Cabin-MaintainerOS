import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../src/components/Markdown';
import { safeExternalUrl } from '../src/lib/links';

const render = (text: string) => renderToStaticMarkup(createElement(Markdown, null, text));

describe('Markdown with hostile input', () => {
  it('keeps a quote in a link URL inside the attribute', () => {
    const html = render('[x](https://a.test/"onmouseover="alert(1))');
    expect(html).toContain('href="https://a.test/%22onmouseover=%22alert(1)"');
    expect(html).not.toMatch(/\sonmouseover=/);
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java&#10;script:alert(1)',
    'data:text/html,hi',
    'file:///etc/passwd',
    'http://a.test',
    '//a.test',
    '/local',
  ])('renders %s as text', (url) => {
    const html = render(`[label](${url})`);
    expect(html).toContain('label');
    expect(html).not.toContain('<a');
    expect(html).not.toContain('href');
  });

  it('shows raw HTML as text', () => {
    const html = render('<script>alert(1)</script>\n\nhi <img src=x onerror=alert(1)> <iframe src="https://a.test"></iframe>');
    expect(html).not.toMatch(/<(script|img|iframe)/);
    expect(html).toContain('&lt;script&gt;');
  });

  it('never loads images and links them by their alt text', () => {
    const html = render('![build badge](https://tracker.test/p.png)');
    expect(html).not.toContain('<img');
    expect(html).toMatch(/<a href="https:\/\/tracker\.test\/p\.png"[^>]*>build badge<\/a>/);
  });

  it('does not nest links for a linked image', () => {
    const html = render('[![badge](https://tracker.test/p.png)](https://a.test/)');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).not.toContain('tracker.test');
    expect(html).toContain('badge');
  });

  it('drops an unsafe image URL', () => {
    expect(render('![alt](javascript:alert(1))')).not.toMatch(/<a|<img|javascript/);
  });

  it('renders GitHub flavoured Markdown', () => {
    const html = render('# T\n\n- [x] done\n\n| a |\n|---|\n| b |\n\n~~old~~ `code`');
    expect(html).toContain('<table');
    expect(html).toContain('<del>');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('<h2');
  });
});

describe('safeExternalUrl', () => {
  it('accepts https and rejects credentials, other schemes and blanks', () => {
    expect(safeExternalUrl('https://github.com/a/b')).toBe('https://github.com/a/b');
    for (const url of ['https://github.com@evil.test/', 'http://a.test', 'mailto:a@b.c', '', null, undefined]) {
      expect(safeExternalUrl(url)).toBeNull();
    }
  });
});
