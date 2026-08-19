import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, escapeAttr, sanitizeUrl } from '../src/utils/sanitize.ts';
import { miniSparkline } from '../src/utils/sparkline.ts';

describe('escapeHtml', () => {
  it('escapes all five HTML-significant characters', () => {
    assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
  });

  it('neutralizes script injection', () => {
    assert.equal(
      escapeHtml('<script>alert("xss")</script>'),
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;',
    );
  });

  it('escapes the ampersand before the entity it introduces', () => {
    assert.equal(escapeHtml('&lt;'), '&amp;lt;');
  });

  it('returns an empty string for empty input', () => {
    assert.equal(escapeHtml(''), '');
    assert.equal(escapeHtml(undefined as unknown as string), '');
  });

  it('leaves safe text untouched', () => {
    assert.equal(escapeHtml('Tehran, Iran — 2024'), 'Tehran, Iran — 2024');
  });

  it('escapeAttr matches escapeHtml', () => {
    const raw = `title="x" & <b>`;
    assert.equal(escapeAttr(raw), escapeHtml(raw));
  });
});

describe('sanitizeUrl', () => {
  it('allows http and https absolute URLs', () => {
    assert.equal(sanitizeUrl('https://worldmonitor.app/news'), 'https://worldmonitor.app/news');
    assert.equal(sanitizeUrl('http://example.com/'), 'http://example.com/');
  });

  it('trims surrounding whitespace', () => {
    assert.equal(sanitizeUrl('  https://example.com/x  '), 'https://example.com/x');
  });

  it('escapes HTML characters in query strings', () => {
    assert.equal(
      sanitizeUrl('https://example.com/?q=<script>&r=1'),
      'https://example.com/?q=%3Cscript%3E&amp;r=1',
    );
  });

  it('rejects javascript: URLs', () => {
    assert.equal(sanitizeUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeUrl('  JavaScript:alert(1)'), '');
  });

  it('rejects data:, file: and vbscript: URLs', () => {
    assert.equal(sanitizeUrl('data:text/html;base64,PHN2Zz4='), '');
    assert.equal(sanitizeUrl('file:///etc/passwd'), '');
    assert.equal(sanitizeUrl('vbscript:msgbox(1)'), '');
  });

  it('allows relative URLs, preserving the original form', () => {
    assert.equal(sanitizeUrl('/api/news'), '/api/news');
    assert.equal(sanitizeUrl('./local.png'), './local.png');
    assert.equal(sanitizeUrl('../up.png'), '../up.png');
    assert.equal(sanitizeUrl('?tab=map'), '?tab=map');
    assert.equal(sanitizeUrl('#section'), '#section');
  });

  it('escapes HTML characters in relative URLs', () => {
    assert.equal(sanitizeUrl('/search?q="><img src=x>'), '/search?q=&quot;&gt;&lt;img src=x&gt;');
  });

  it('rejects schemeless paths that are neither absolute nor explicitly relative', () => {
    assert.equal(sanitizeUrl('example.com/path'), '');
    assert.equal(sanitizeUrl('mailto:a@b.com'), '');
  });

  it('returns an empty string for empty or blank input', () => {
    assert.equal(sanitizeUrl(''), '');
    assert.equal(sanitizeUrl('   '), '');
    assert.equal(sanitizeUrl(undefined as unknown as string), '');
  });
});

describe('miniSparkline', () => {
  it('returns an empty string without at least two points', () => {
    assert.equal(miniSparkline(undefined, 1), '');
    assert.equal(miniSparkline([], 1), '');
    assert.equal(miniSparkline([5], 1), '');
  });

  it('renders an svg spanning the requested width', () => {
    const svg = miniSparkline([1, 2, 3], 1, 60, 20);
    assert.match(svg, /^<svg width="60" height="20" viewBox="0 0 60 20"/);
    assert.match(svg, /class="mini-sparkline"/);
    assert.match(svg, /points="0\.0,[\d.]+ 30\.0,[\d.]+ 60\.0,[\d.]+"/);
  });

  it('maps the minimum to the bottom and the maximum to the top', () => {
    const svg = miniSparkline([0, 10], 1, 50, 16);
    const points = /points="([^"]+)"/.exec(svg)?.[1]?.split(' ') ?? [];
    assert.equal(points[0], '0.0,15.0');
    assert.equal(points[1], '50.0,1.0');
  });

  it('colors positive and zero change green, negative red', () => {
    assert.match(miniSparkline([1, 2], 0.5), /stroke="var\(--green\)"/);
    assert.match(miniSparkline([1, 2], 0), /stroke="var\(--green\)"/);
    assert.match(miniSparkline([2, 1], -0.5), /stroke="var\(--red\)"/);
  });

  it('treats a null change as negative', () => {
    assert.match(miniSparkline([1, 2], null), /stroke="var\(--red\)"/);
  });

  it('handles a flat series without dividing by zero', () => {
    const svg = miniSparkline([4, 4, 4], 0, 50, 16);
    assert.match(svg, /points="0\.0,15\.0 25\.0,15\.0 50\.0,15\.0"/);
  });
});
