import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEntityIndex,
  getEntityIndex,
  lookupEntityByAlias,
  lookupEntitiesByKeyword,
  lookupEntitiesBySector,
  findRelatedEntities,
  findEntitiesInText,
  getEntityDisplayName,
} from '../src/services/entity-index.ts';
import type { EntityEntry } from '../src/config/entities.ts';

const FIXTURES: EntityEntry[] = [
  {
    id: 'ACME',
    type: 'company',
    name: 'Acme Corporation',
    aliases: ['acme', 'AcmeCorp'],
    keywords: ['anvils', 'rockets'],
    sector: 'Industrials',
    related: ['GLOBEX', 'MISSING'],
  },
  {
    id: 'GLOBEX',
    type: 'company',
    name: 'Globex Inc.',
    aliases: ['globex'],
    keywords: ['rockets'],
    sector: 'industrials',
  },
  {
    id: '^SPX',
    type: 'index',
    name: 'Fixture Index',
    aliases: ['fx', 'fixture index'],
    keywords: ['benchmark'],
  },
];

describe('buildEntityIndex', () => {
  const index = buildEntityIndex(FIXTURES);

  it('indexes every entity by id', () => {
    assert.deepEqual([...index.byId.keys()], ['ACME', 'GLOBEX', '^SPX']);
    assert.equal(index.byId.get('ACME')?.name, 'Acme Corporation');
  });

  it('indexes aliases, ids and names lowercased', () => {
    assert.equal(index.byAlias.get('acmecorp'), 'ACME');
    assert.equal(index.byAlias.get('acme corporation'), 'ACME');
    assert.equal(index.byAlias.get('^spx'), '^SPX');
  });

  it('groups multiple entities under a shared keyword', () => {
    assert.deepEqual([...(index.byKeyword.get('rockets') ?? [])], ['ACME', 'GLOBEX']);
    assert.deepEqual([...(index.byKeyword.get('anvils') ?? [])], ['ACME']);
  });

  it('folds sector casing together and omits entities without a sector', () => {
    assert.deepEqual([...(index.bySector.get('industrials') ?? [])], ['ACME', 'GLOBEX']);
    assert.equal(index.bySector.size, 1);
  });

  it('groups entities by type', () => {
    assert.deepEqual([...(index.byType.get('company') ?? [])], ['ACME', 'GLOBEX']);
    assert.deepEqual([...(index.byType.get('index') ?? [])], ['^SPX']);
  });

  it('returns empty maps for an empty registry', () => {
    const empty = buildEntityIndex([]);
    assert.equal(empty.byId.size, 0);
    assert.equal(empty.byAlias.size, 0);
    assert.equal(empty.byType.size, 0);
  });
});

describe('getEntityIndex', () => {
  it('caches the index built from the real registry', () => {
    const first = getEntityIndex();
    assert.equal(getEntityIndex(), first);
    assert.ok(first.byId.size > 0);
  });
});

describe('registry lookups', () => {
  it('resolves aliases case-insensitively', () => {
    const bySymbol = lookupEntityByAlias('AAPL');
    assert.equal(bySymbol?.id, 'AAPL');
    assert.equal(lookupEntityByAlias('apple')?.id, 'AAPL');
    assert.equal(lookupEntityByAlias('APPLE')?.id, 'AAPL');
  });

  it('returns undefined for unknown aliases', () => {
    assert.equal(lookupEntityByAlias('definitely-not-an-entity'), undefined);
  });

  it('returns every entity sharing a keyword', () => {
    const matches = lookupEntitiesByKeyword('cloud');
    assert.ok(matches.length > 1);
    assert.ok(matches.every(e => e.keywords.some(k => k.toLowerCase() === 'cloud')));
    assert.deepEqual(lookupEntitiesByKeyword('no-such-keyword'), []);
  });

  it('returns every entity in a sector', () => {
    const tech = lookupEntitiesBySector('technology');
    assert.ok(tech.length > 1);
    assert.ok(tech.every(e => e.sector?.toLowerCase() === 'technology'));
    assert.deepEqual(lookupEntitiesBySector('no-such-sector'), []);
  });

  it('resolves related entity ids to entries', () => {
    const apple = lookupEntityByAlias('apple');
    const related = findRelatedEntities('AAPL');
    assert.equal(related.length, apple?.related?.length);
    assert.ok(related.every(e => apple?.related?.includes(e.id)));
  });

  it('returns no related entities for unknown or unrelated ids', () => {
    assert.deepEqual(findRelatedEntities('definitely-not-an-entity'), []);
  });

  it('getEntityDisplayName falls back to the id', () => {
    assert.equal(getEntityDisplayName('AAPL'), 'Apple Inc.');
    assert.equal(getEntityDisplayName('UNKNOWN-ID'), 'UNKNOWN-ID');
  });
});

describe('findEntitiesInText', () => {
  it('matches an alias on a word boundary and reports its position', () => {
    const matches = findEntitiesInText('Apple unveils a new chip');
    const apple = matches.find(m => m.entityId === 'AAPL');
    assert.ok(apple);
    assert.equal(apple.matchType, 'alias');
    assert.equal(apple.matchedText, 'Apple');
    assert.equal(apple.position, 0);
    assert.equal(apple.confidence, 0.95);
  });

  it('does not match an alias embedded in a longer word', () => {
    const matches = findEntitiesInText('Pineapples are unrelated to grapples');
    assert.equal(matches.find(m => m.entityId === 'AAPL'), undefined);
  });

  it('reports each entity at most once', () => {
    const matches = findEntitiesInText('Apple, apple and AAPL again');
    assert.equal(matches.filter(m => m.entityId === 'AAPL').length, 1);
  });

  it('scores keyword matches below alias matches and sorts by confidence', () => {
    const matches = findEntitiesInText('Apple grows its cloud business');
    const confidences = matches.map(m => m.confidence);
    assert.deepEqual(confidences, [...confidences].sort((a, b) => b - a));
    const keywordMatch = matches.find(m => m.matchType === 'keyword');
    assert.equal(keywordMatch?.confidence, 0.7);
  });

  it('returns no matches for text without entities', () => {
    assert.deepEqual(findEntitiesInText('the quick brown fox jumps'), []);
  });

  it('ignores aliases shorter than three characters', () => {
    const matches = findEntitiesInText('Reported by AI in the EU');
    assert.ok(matches.every(m => m.matchedText.length >= 3));
  });

  it('treats regex metacharacters in aliases literally', () => {
    assert.doesNotThrow(() => findEntitiesInText('^GSPC s&p 500 (index) [note] a+b'));
    const matches = findEntitiesInText('The s&p 500 slipped today');
    assert.ok(matches.some(m => m.entityId === '^GSPC'));
  });
});
