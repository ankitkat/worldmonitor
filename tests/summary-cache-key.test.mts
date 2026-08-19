import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hashString } from '../src/utils/hash.ts';
import { hashString as serverHashString } from '../server/_shared/hash.ts';
import {
  CACHE_VERSION,
  canonicalizeSummaryInputs,
  buildSummaryCacheKey,
} from '../src/utils/summary-cache-key.ts';

describe('hashString', () => {
  it('is deterministic', () => {
    assert.equal(hashString('iran strikes'), hashString('iran strikes'));
  });

  it('is case- and whitespace-sensitive', () => {
    assert.notEqual(hashString('Iran'), hashString('iran'));
    assert.notEqual(hashString('a b'), hashString('ab'));
  });

  it('emits lowercase base36 within the 52-bit safe-integer range', () => {
    const hash = hashString('some headline about markets');
    assert.match(hash, /^[0-9a-z]+$/);
    assert.ok(Number.parseInt(hash, 36) < 2 ** 52);
  });

  it('hashes the empty string to the unmixed FNV-1a offset basis', () => {
    assert.equal(hashString(''), Number(0xcbf29ce484222325n).toString(36));
  });

  it('produces distinct hashes for similar inputs', () => {
    const hashes = new Set(['iran', 'iraq', 'irak', 'nari'].map(hashString));
    assert.equal(hashes.size, 4);
  });

  it('matches the server implementation so cache keys never diverge', () => {
    for (const input of ['', 'a', 'Iran strikes Israel', 'summary:v5:brief', '🌍 unicode']) {
      assert.equal(hashString(input), serverHashString(input), `diverged for "${input}"`);
    }
  });
});

describe('canonicalizeSummaryInputs', () => {
  it('keeps at most 10 headlines', () => {
    const headlines = Array.from({ length: 15 }, (_, i) => `headline ${i}`);
    const canon = canonicalizeSummaryInputs(headlines);
    assert.equal(canon.headlines.length, 10);
    assert.equal(canon.headlines[9], 'headline 9');
  });

  it('truncates each headline to 500 characters', () => {
    const canon = canonicalizeSummaryInputs(['x'.repeat(600)]);
    assert.equal(canon.headlines[0].length, 500);
  });

  it('replaces non-string headlines with an empty string', () => {
    const canon = canonicalizeSummaryInputs([null, 42, 'real'] as unknown as string[]);
    assert.deepEqual(canon.headlines, ['', '', 'real']);
  });

  it('truncates geo context to 2000 characters and defaults it to empty', () => {
    assert.equal(canonicalizeSummaryInputs([], 'g'.repeat(2500)).geoContext.length, 2000);
    assert.equal(canonicalizeSummaryInputs([]).geoContext, '');
    assert.equal(canonicalizeSummaryInputs([], 123 as unknown as string).geoContext, '');
  });
});

describe('buildSummaryCacheKey', () => {
  const headlines = ['Iran strikes', 'Markets fall', 'Cables cut'];

  it('emits summary:<version>:<mode>:<variant>:<lang>:<hash>', () => {
    const key = buildSummaryCacheKey(headlines, 'brief', undefined, 'tech', 'de');
    assert.match(key, new RegExp(`^summary:${CACHE_VERSION}:brief:tech:de:[0-9a-z]+$`));
  });

  it('defaults variant to full and language to en', () => {
    const key = buildSummaryCacheKey(headlines, 'brief');
    assert.match(key, new RegExp(`^summary:${CACHE_VERSION}:brief:full:en:`));
  });

  it('lowercases variant and language', () => {
    assert.ok(buildSummaryCacheKey(headlines, 'brief', undefined, 'TECH', 'DE')
      .startsWith(`summary:${CACHE_VERSION}:brief:tech:de:`));
  });

  it('is insensitive to the order of the first five headlines', () => {
    const a = buildSummaryCacheKey(['a', 'b', 'c'], 'brief');
    const b = buildSummaryCacheKey(['c', 'a', 'b'], 'brief');
    assert.equal(a, b);
  });

  it('ignores headlines beyond the first five', () => {
    const base = ['a', 'b', 'c', 'd', 'e'];
    assert.equal(
      buildSummaryCacheKey(base, 'brief'),
      buildSummaryCacheKey([...base, 'f', 'g'], 'brief'),
    );
  });

  it('changes when a headline within the key window changes', () => {
    assert.notEqual(
      buildSummaryCacheKey(['a', 'b'], 'brief'),
      buildSummaryCacheKey(['a', 'z'], 'brief'),
    );
  });

  it('changes with the mode', () => {
    assert.notEqual(
      buildSummaryCacheKey(headlines, 'brief'),
      buildSummaryCacheKey(headlines, 'deep'),
    );
  });

  it('appends a short geo-context suffix only when geo context is present', () => {
    const withGeo = buildSummaryCacheKey(headlines, 'brief', 'lat=32,lon=35');
    const without = buildSummaryCacheKey(headlines, 'brief');
    assert.match(withGeo, /:g[0-9a-z]{1,6}$/);
    assert.equal(withGeo.replace(/:g[0-9a-z]+$/, ''), without);
    assert.equal(buildSummaryCacheKey(headlines, 'brief', ''), without);
  });

  it('distinguishes different geo contexts', () => {
    assert.notEqual(
      buildSummaryCacheKey(headlines, 'brief', 'Tehran'),
      buildSummaryCacheKey(headlines, 'brief', 'Beirut'),
    );
  });

  it('keys translate mode by target language instead of variant plus language', () => {
    const key = buildSummaryCacheKey(headlines, 'translate', undefined, 'fr');
    assert.match(key, new RegExp(`^summary:${CACHE_VERSION}:translate:fr:[0-9a-z]+$`));
  });

  // Current behaviour: variant defaults to 'full' before the lang fallback is
  // consulted, so an omitted variant keys translate results under 'full'.
  it('keys translate mode under the default variant when no variant is given', () => {
    const key = buildSummaryCacheKey(headlines, 'translate', undefined, undefined, 'es');
    assert.match(key, new RegExp(`^summary:${CACHE_VERSION}:translate:full:[0-9a-z]+$`));
  });
});
