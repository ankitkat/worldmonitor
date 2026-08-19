import { describe, it, expect, vi } from 'vitest';
import {
  STOP_WORDS,
  TOPIC_MAPPINGS,
  SIGNAL_CONTEXT,
  tokenize,
  jaccardSimilarity,
  includesKeyword,
  escapeRegex,
  containsTopicKeyword,
  findRelatedTopics,
  generateSignalId,
  generateDedupeKey,
  getSignalContext,
  type SignalType,
} from '@/utils/analysis-constants';

// The real module pulls i18next in; echo the key so assertions stay on the
// key-selection logic of getSignalContext.
vi.mock('@/services/i18n', () => ({ t: (key: string) => key }));

describe('tokenize', () => {
  it('lowercases and splits on non-alphanumerics', () => {
    expect(tokenize('Iran-Israel: ESCALATION!')).toEqual(new Set(['iran', 'israel', 'escalation']));
  });

  it('drops tokens of two characters or fewer', () => {
    expect(tokenize('UN AI oil war')).toEqual(new Set(['oil', 'war']));
  });

  it('drops stop words', () => {
    expect(STOP_WORDS.has('the')).toBe(true);
    expect(tokenize('the war and the peace')).toEqual(new Set(['war', 'peace']));
  });

  it('deduplicates repeated words', () => {
    expect(tokenize('oil oil oil prices')).toEqual(new Set(['oil', 'prices']));
  });

  it('keeps digits', () => {
    expect(tokenize('Brent hits 100 dollars')).toContain('100');
  });

  it('returns an empty set for empty or stop-word-only text', () => {
    expect(tokenize('').size).toBe(0);
    expect(tokenize('the a an of').size).toBe(0);
  });
});

describe('jaccardSimilarity', () => {
  it('is 1 for identical sets', () => {
    expect(jaccardSimilarity(new Set(['a', 'b']), new Set(['b', 'a']))).toBe(1);
  });

  it('is 0 for disjoint sets', () => {
    expect(jaccardSimilarity(new Set(['a']), new Set(['b']))).toBe(0);
  });

  it('is intersection over union for partial overlap', () => {
    expect(jaccardSimilarity(new Set(['a', 'b', 'c']), new Set(['b', 'c', 'd']))).toBeCloseTo(2 / 4);
  });

  it('returns 0 when both sets are empty instead of NaN', () => {
    expect(jaccardSimilarity(new Set(), new Set())).toBe(0);
  });

  it('returns 0 when one set is empty', () => {
    expect(jaccardSimilarity(new Set(['a']), new Set())).toBe(0);
  });

  it('is symmetric', () => {
    const a = new Set(['iran', 'strike', 'oil']);
    const b = new Set(['iran', 'oil']);
    expect(jaccardSimilarity(a, b)).toBe(jaccardSimilarity(b, a));
  });
});

describe('includesKeyword', () => {
  it('matches substrings anywhere in the text', () => {
    expect(includesKeyword('gas pipeline shutdown', ['pipeline'])).toBe(true);
    expect(includesKeyword('gas pipelines shut', ['pipeline'])).toBe(true);
  });

  it('is false when no keyword matches or the list is empty', () => {
    expect(includesKeyword('gas pipeline', ['tanker'])).toBe(false);
    expect(includesKeyword('gas pipeline', [])).toBe(false);
  });
});

describe('escapeRegex', () => {
  it('escapes regex metacharacters', () => {
    expect(escapeRegex('a+b (c)')).toBe('a\\+b \\(c\\)');
    expect(new RegExp(escapeRegex('^GSPC')).test('^GSPC')).toBe(true);
  });

  it('leaves plain text unchanged', () => {
    expect(escapeRegex('iran')).toBe('iran');
  });
});

describe('containsTopicKeyword', () => {
  it('matches on word boundaries only', () => {
    expect(containsTopicKeyword('iran strikes back', 'iran')).toBe(true);
    expect(containsTopicKeyword('iranian officials', 'iran')).toBe(false);
  });

  it('is case-insensitive and trims the keyword', () => {
    expect(containsTopicKeyword('IRAN talks', '  Iran ')).toBe(true);
  });

  it('is false for an empty keyword', () => {
    expect(containsTopicKeyword('iran', '')).toBe(false);
    expect(containsTopicKeyword('iran', '   ')).toBe(false);
  });

  it('treats regex metacharacters literally', () => {
    expect(containsTopicKeyword('s&p 500 falls', 's&p')).toBe(true);
    expect(() => containsTopicKeyword('anything', 'a+b(')).not.toThrow();
  });
});

describe('findRelatedTopics', () => {
  it('expands a mapped topic into its related topics', () => {
    expect(findRelatedTopics('Will Iran retaliate?')).toEqual(TOPIC_MAPPINGS.iran);
  });

  it('merges mappings without duplicates', () => {
    const related = findRelatedTopics('Iran and Israel escalation');
    expect(new Set(related).size).toBe(related.length);
    expect(related).toContain('iran');
    expect(related).toContain('israel');
    expect(related).toContain('oil');
  });

  it('returns an empty array when nothing maps', () => {
    expect(findRelatedTopics('local bakery opens')).toEqual([]);
  });

  it('does not match a mapped key inside a longer word', () => {
    expect(findRelatedTopics('Chinatown festival')).toEqual([]);
  });
});

describe('generateSignalId', () => {
  it('produces unique prefixed ids', () => {
    const ids = new Set(Array.from({ length: 50 }, generateSignalId));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id.startsWith('sig-')).toBe(true);
  });
});

describe('generateDedupeKey', () => {
  it('rounds the value to one decimal for non-market signals', () => {
    expect(generateDedupeKey('velocity_spike', 'iran', 12.34)).toBe('velocity_spike:iran:12.3');
    expect(generateDedupeKey('velocity_spike', 'iran', 12.36)).toBe('velocity_spike:iran:12.4');
  });

  it('collapses small value drift into the same key', () => {
    expect(generateDedupeKey('velocity_spike', 'iran', 12.31))
      .toBe(generateDedupeKey('velocity_spike', 'iran', 12.34));
  });

  it('ignores the value entirely for market signals', () => {
    for (const type of ['silent_divergence', 'flow_price_divergence', 'explained_market_move']) {
      expect(generateDedupeKey(type, 'CL=F', 2.5)).toBe(`${type}:CL=F`);
      expect(generateDedupeKey(type, 'CL=F', 9.9)).toBe(generateDedupeKey(type, 'CL=F', 2.5));
    }
  });

  it('keys different identifiers and types apart', () => {
    expect(generateDedupeKey('convergence', 'a', 3)).not.toBe(generateDedupeKey('convergence', 'b', 3));
    expect(generateDedupeKey('convergence', 'a', 3)).not.toBe(generateDedupeKey('triangulation', 'a', 3));
  });
});

describe('getSignalContext', () => {
  it('builds translation keys from a known signal type', () => {
    expect(getSignalContext('triangulation')).toEqual({
      whyItMatters: 'signals.context.triangulation.whyItMatters',
      actionableInsight: 'signals.context.triangulation.actionableInsight',
      confidenceNote: 'signals.context.triangulation.confidenceNote',
    });
  });

  it('falls back for an unknown signal type', () => {
    const ctx = getSignalContext('not_a_signal' as SignalType);
    expect(ctx.whyItMatters).toBe('signals.context.fallback.whyItMatters');
  });

  it('has a static context entry for every signal type', () => {
    for (const [type, ctx] of Object.entries(SIGNAL_CONTEXT)) {
      expect(ctx.whyItMatters, type).toBeTruthy();
      expect(ctx.actionableInsight, type).toBeTruthy();
      expect(ctx.confidenceNote, type).toBeTruthy();
    }
  });
});
