import { describe, it, expect } from 'vitest';
import {
  clusterNewsCore,
  detectPipelineFlowDrops,
  detectConvergence,
  detectTriangulation,
  analyzeCorrelationsCore,
  type ClusteredEventCore,
  type MarketDataCore,
  type NewsItemCore,
  type PredictionMarketCore,
  type SourceType,
  type StreamSnapshot,
} from '@/services/analysis-core';

const BASE = new Date('2026-01-01T00:00:00Z');

function newsItem(overrides: Partial<NewsItemCore> & { title: string; source: string }): NewsItemCore {
  return {
    link: `https://example.test/${encodeURIComponent(overrides.title)}`,
    pubDate: BASE,
    isAlert: false,
    ...overrides,
  };
}

function clusteredEvent(overrides: Partial<ClusteredEventCore> & { id: string; primaryTitle: string }): ClusteredEventCore {
  return {
    primarySource: 'Reuters',
    primaryLink: 'https://example.test/a',
    sourceCount: overrides.allItems?.length ?? 1,
    topSources: [],
    allItems: [],
    firstSeen: BASE,
    lastUpdated: BASE,
    isAlert: false,
    ...overrides,
  };
}

// Every source is tier 2 unless the test overrides it.
const flatTier = () => 2;

function recorder() {
  const seen = new Set<string>();
  return {
    seen,
    isRecentDuplicate: (key: string) => seen.has(key),
    markSignalSeen: (key: string) => void seen.add(key),
  };
}

function sourceTypeMap(map: Record<string, SourceType>) {
  return (source: string): SourceType => map[source] ?? 'other';
}

describe('clusterNewsCore', () => {
  it('returns an empty array for no items', () => {
    expect(clusterNewsCore([], flatTier)).toEqual([]);
  });

  it('groups near-duplicate titles and keeps unrelated ones apart', () => {
    const clusters = clusterNewsCore(
      [
        newsItem({ source: 'Reuters', title: 'Iran launches missile strike on Israel' }),
        newsItem({ source: 'AP', title: 'Iran launches missile strike against Israel' }),
        newsItem({ source: 'CNBC', title: 'Fed holds interest rates steady' }),
      ],
      flatTier
    );

    expect(clusters).toHaveLength(2);
    const iranCluster = clusters.find(c => c.primaryTitle.includes('Iran'))!;
    expect(iranCluster.sourceCount).toBe(2);
    expect(iranCluster.allItems.map(i => i.source).sort()).toEqual(['AP', 'Reuters']);
    expect(clusters.find(c => c.primaryTitle.includes('Fed'))!.sourceCount).toBe(1);
  });

  it('keeps titles below the similarity threshold in separate clusters', () => {
    const clusters = clusterNewsCore(
      [
        newsItem({ source: 'Reuters', title: 'Iran missile strike reported' }),
        newsItem({ source: 'AP', title: 'Iran nuclear negotiations resume Vienna talks today' }),
      ],
      flatTier
    );
    expect(clusters).toHaveLength(2);
  });

  it('picks the lowest-tier source as primary and orders topSources by tier', () => {
    const tiers: Record<string, number> = { Blogger: 3, Reuters: 1, AP: 2 };
    const [cluster] = clusterNewsCore(
      [
        newsItem({ source: 'Blogger', title: 'Iran launches missile strike on Israel' }),
        newsItem({ source: 'Reuters', title: 'Iran launches missile strike against Israel' }),
        newsItem({ source: 'AP', title: 'Iran launches missile strikes on Israel' }),
      ],
      source => tiers[source] ?? 5
    );

    expect(cluster!.primarySource).toBe('Reuters');
    expect(cluster!.topSources.map(s => s.name)).toEqual(['Reuters', 'AP', 'Blogger']);
    expect(cluster!.topSources[0]!.tier).toBe(1);
  });

  it('prefers an explicit item tier over the tier callback', () => {
    const [cluster] = clusterNewsCore(
      [
        newsItem({ source: 'Blogger', title: 'Iran launches missile strike on Israel', tier: 1 }),
        newsItem({ source: 'Reuters', title: 'Iran launches missile strike against Israel' }),
      ],
      () => 2
    );
    expect(cluster!.primarySource).toBe('Blogger');
  });

  it('breaks tier ties with the newer publication date', () => {
    const older = new Date(BASE.getTime() - 60_000);
    const [cluster] = clusterNewsCore(
      [
        newsItem({ source: 'AP', title: 'Iran launches missile strike on Israel', pubDate: older }),
        newsItem({ source: 'Reuters', title: 'Iran launches missile strike against Israel', pubDate: BASE }),
      ],
      flatTier
    );
    expect(cluster!.primarySource).toBe('Reuters');
    expect(cluster!.firstSeen).toEqual(older);
    expect(cluster!.lastUpdated).toEqual(BASE);
  });

  it('propagates alert state, monitor color and language from the cluster', () => {
    const [cluster] = clusterNewsCore(
      [
        newsItem({ source: 'Reuters', title: 'Iran launches missile strike on Israel', lang: 'en' }),
        newsItem({
          source: 'AP',
          title: 'Iran launches missile strike against Israel',
          isAlert: true,
          monitorColor: '#ff0000',
        }),
      ],
      flatTier
    );
    expect(cluster!.isAlert).toBe(true);
    expect(cluster!.monitorColor).toBe('#ff0000');
    expect(cluster!.lang).toBe('en');
  });

  it('uses the most common coordinates and omits them when absent', () => {
    const [withGeo] = clusterNewsCore(
      [
        newsItem({ source: 'Reuters', title: 'Iran launches missile strike on Israel', lat: 32, lon: 35 }),
        newsItem({ source: 'AP', title: 'Iran launches missile strike against Israel', lat: 32, lon: 35 }),
        newsItem({ source: 'AFP', title: 'Iran launches missile strikes on Israel', lat: 10, lon: 10 }),
      ],
      flatTier
    );
    expect([withGeo!.lat, withGeo!.lon]).toEqual([32, 35]);

    const [withoutGeo] = clusterNewsCore(
      [newsItem({ source: 'Reuters', title: 'Iran launches missile strike on Israel' })],
      flatTier
    );
    expect(withoutGeo!.lat).toBeUndefined();
    expect(withoutGeo!.lon).toBeUndefined();
  });

  it('sorts clusters by most recently updated', () => {
    const clusters = clusterNewsCore(
      [
        newsItem({
          source: 'CNBC',
          title: 'Fed holds interest rates steady',
          pubDate: new Date(BASE.getTime() - 3_600_000),
        }),
        newsItem({ source: 'Reuters', title: 'Iran launches missile strike on Israel', pubDate: BASE }),
      ],
      flatTier
    );
    expect(clusters.map(c => c.primaryTitle)).toEqual([
      'Iran launches missile strike on Israel',
      'Fed holds interest rates steady',
    ]);
  });

  it('gives every cluster a deterministic id derived from its earliest item', () => {
    const items = [newsItem({ source: 'Reuters', title: 'Iran launches missile strike on Israel' })];
    const [first] = clusterNewsCore(items, flatTier);
    const [second] = clusterNewsCore(items, flatTier);
    expect(first!.id).toBe(second!.id);
    expect(first!.id).toBe(`${BASE.getTime()}-Iranlaunchesmissil`);
  });
});

describe('detectPipelineFlowDrops', () => {
  it('emits a signal when pipeline and flow-drop keywords co-occur', () => {
    const rec = recorder();
    const signals = detectPipelineFlowDrops(
      [clusteredEvent({ id: 'e1', primaryTitle: 'Nord Stream pipeline shutdown after leak', sourceCount: 4 })],
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );

    expect(signals).toHaveLength(1);
    expect(signals[0]!.type).toBe('flow_drop');
    expect(signals[0]!.data.newsVelocity).toBe(4);
    expect(signals[0]!.confidence).toBeCloseTo(0.8);
    expect(rec.seen.size).toBe(1);
  });

  it('caps confidence at 0.9 for very broadly covered events', () => {
    const rec = recorder();
    const [signal] = detectPipelineFlowDrops(
      [clusteredEvent({ id: 'e1', primaryTitle: 'Pipeline outage halts flow', sourceCount: 40 })],
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );
    expect(signal!.confidence).toBe(0.9);
  });

  it('requires both keyword families', () => {
    const rec = recorder();
    expect(
      detectPipelineFlowDrops(
        [
          clusteredEvent({ id: 'a', primaryTitle: 'New pipeline opens in Texas' }),
          clusteredEvent({ id: 'b', primaryTitle: 'Factory shutdown announced' }),
        ],
        rec.isRecentDuplicate,
        rec.markSignalSeen
      )
    ).toEqual([]);
  });

  it('matches keywords found only in secondary items', () => {
    const rec = recorder();
    const signals = detectPipelineFlowDrops(
      [
        clusteredEvent({
          id: 'e1',
          primaryTitle: 'Energy update from Europe',
          allItems: [newsItem({ source: 'AP', title: 'Gas pipeline flow reduced overnight' })],
        }),
      ],
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );
    expect(signals).toHaveLength(1);
  });

  it('suppresses a repeat of an already-seen signal', () => {
    const rec = recorder();
    const events = [clusteredEvent({ id: 'e1', primaryTitle: 'Pipeline shutdown reported', sourceCount: 4 })];
    expect(detectPipelineFlowDrops(events, rec.isRecentDuplicate, rec.markSignalSeen)).toHaveLength(1);
    expect(detectPipelineFlowDrops(events, rec.isRecentDuplicate, rec.markSignalSeen)).toEqual([]);
  });
});

describe('detectConvergence', () => {
  const now = Date.now();
  const recentItems = (sources: string[]) =>
    sources.map(source => newsItem({ source, title: `${source} report`, pubDate: new Date(now) }));

  const getSourceType = sourceTypeMap({ Reuters: 'wire', StateDept: 'gov', Janes: 'intel', Blog: 'other' });

  it('emits a signal when three distinct source types agree', () => {
    const rec = recorder();
    const signals = detectConvergence(
      [
        clusteredEvent({
          id: 'e1',
          primaryTitle: 'Strike reported near border',
          allItems: recentItems(['Reuters', 'StateDept', 'Janes']),
        }),
      ],
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );

    expect(signals).toHaveLength(1);
    expect(signals[0]!.type).toBe('convergence');
    expect(signals[0]!.data.newsVelocity).toBe(3);
    expect(signals[0]!.data.relatedTopics!.sort()).toEqual(['gov', 'intel', 'wire']);
    expect(signals[0]!.confidence).toBeCloseTo(0.9);
  });

  it('ignores events with fewer than three items', () => {
    const rec = recorder();
    expect(
      detectConvergence(
        [clusteredEvent({ id: 'e1', primaryTitle: 'Small story', allItems: recentItems(['Reuters', 'StateDept']) })],
        getSourceType,
        rec.isRecentDuplicate,
        rec.markSignalSeen
      )
    ).toEqual([]);
  });

  it('ignores events whose items are outside the one-hour window', () => {
    const rec = recorder();
    const stale = ['Reuters', 'StateDept', 'Janes'].map(source =>
      newsItem({ source, title: `${source} report`, pubDate: new Date(now - 2 * 60 * 60 * 1000) })
    );
    expect(
      detectConvergence(
        [clusteredEvent({ id: 'e1', primaryTitle: 'Old story', allItems: stale })],
        getSourceType,
        rec.isRecentDuplicate,
        rec.markSignalSeen
      )
    ).toEqual([]);
  });

  it('ignores events covered by too few source types', () => {
    const rec = recorder();
    expect(
      detectConvergence(
        [
          clusteredEvent({
            id: 'e1',
            primaryTitle: 'Wire-only story',
            allItems: recentItems(['Reuters', 'Reuters', 'Reuters']),
          }),
        ],
        getSourceType,
        rec.isRecentDuplicate,
        rec.markSignalSeen
      )
    ).toEqual([]);
  });

  it('does not count "other" toward the three required named types', () => {
    const rec = recorder();
    expect(
      detectConvergence(
        [
          clusteredEvent({
            id: 'e1',
            primaryTitle: 'Partly sourced story',
            allItems: recentItems(['Reuters', 'StateDept', 'Blog']),
          }),
        ],
        getSourceType,
        rec.isRecentDuplicate,
        rec.markSignalSeen
      )
    ).toEqual([]);
  });

  it('suppresses duplicates', () => {
    const rec = recorder();
    const events = [
      clusteredEvent({
        id: 'e1',
        primaryTitle: 'Strike reported near border',
        allItems: recentItems(['Reuters', 'StateDept', 'Janes']),
      }),
    ];
    expect(detectConvergence(events, getSourceType, rec.isRecentDuplicate, rec.markSignalSeen)).toHaveLength(1);
    expect(detectConvergence(events, getSourceType, rec.isRecentDuplicate, rec.markSignalSeen)).toEqual([]);
  });
});

describe('detectTriangulation', () => {
  const getSourceType = sourceTypeMap({
    Reuters: 'wire',
    StateDept: 'gov',
    Janes: 'intel',
    Mainstream: 'mainstream',
  });
  const items = (sources: string[]) => sources.map(source => newsItem({ source, title: `${source} report` }));

  it('requires wire, gov and intel together', () => {
    const rec = recorder();
    const signals = detectTriangulation(
      [
        clusteredEvent({
          id: 'e1',
          primaryTitle: 'Airstrike confirmed by three source families',
          sourceCount: 3,
          allItems: items(['Reuters', 'StateDept', 'Janes']),
        }),
      ],
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );

    expect(signals).toHaveLength(1);
    expect(signals[0]!.type).toBe('triangulation');
    expect(signals[0]!.confidence).toBe(0.9);
    expect(signals[0]!.data.relatedTopics!.sort()).toEqual(['gov', 'intel', 'wire']);
  });

  it('ignores clusters missing one of the critical types', () => {
    const rec = recorder();
    expect(
      detectTriangulation(
        [
          clusteredEvent({
            id: 'e1',
            primaryTitle: 'Two-family story',
            allItems: items(['Reuters', 'StateDept', 'Mainstream']),
          }),
        ],
        getSourceType,
        rec.isRecentDuplicate,
        rec.markSignalSeen
      )
    ).toEqual([]);
  });

  it('ignores clusters with fewer than three items', () => {
    const rec = recorder();
    expect(
      detectTriangulation(
        [clusteredEvent({ id: 'e1', primaryTitle: 'Thin story', allItems: items(['Reuters', 'Janes']) })],
        getSourceType,
        rec.isRecentDuplicate,
        rec.markSignalSeen
      )
    ).toEqual([]);
  });

  it('suppresses duplicates', () => {
    const rec = recorder();
    const events = [
      clusteredEvent({
        id: 'e1',
        primaryTitle: 'Airstrike confirmed',
        allItems: items(['Reuters', 'StateDept', 'Janes']),
      }),
    ];
    expect(detectTriangulation(events, getSourceType, rec.isRecentDuplicate, rec.markSignalSeen)).toHaveLength(1);
    expect(detectTriangulation(events, getSourceType, rec.isRecentDuplicate, rec.markSignalSeen)).toEqual([]);
  });
});

describe('analyzeCorrelationsCore', () => {
  const getSourceType = sourceTypeMap({ Reuters: 'wire' });

  it('returns no signals on the first run and seeds a snapshot', () => {
    const rec = recorder();
    const markets: MarketDataCore[] = [
      { symbol: 'CL=F', name: 'Crude Oil', display: 'Oil', price: 80, change: 5 },
    ];
    const predictions: PredictionMarketCore[] = [{ title: 'Will Iran strike Israel?', yesPrice: 40 }];

    const { signals, snapshot } = analyzeCorrelationsCore(
      [clusteredEvent({ id: 'e1', primaryTitle: 'Iran tensions rise', sourceCount: 2 })],
      predictions,
      markets,
      null,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );

    expect(signals).toEqual([]);
    expect(snapshot.marketChanges.get('CL=F')).toBe(5);
    expect(snapshot.predictionChanges.get('Will Iran strike Israel?')).toBe(40);
    expect(snapshot.newsVelocity.get('iran')).toBe(2);
    expect(snapshot.topicVelocityHistory.get('iran')).toHaveLength(1);
    expect(snapshot.timestamp).toBeGreaterThan(0);
  });

  it('treats a missing market change as zero in the snapshot', () => {
    const rec = recorder();
    const { snapshot } = analyzeCorrelationsCore(
      [],
      [],
      [{ symbol: 'CL=F', name: 'Crude Oil', display: 'Oil', price: null, change: null }],
      null,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );
    expect(snapshot.marketChanges.get('CL=F')).toBe(0);
  });

  it('flags a prediction market shift with little news coverage', () => {
    const rec = recorder();
    const previous: StreamSnapshot = {
      newsVelocity: new Map(),
      marketChanges: new Map(),
      predictionChanges: new Map([['Will Iran strike Israel?', 40]]),
      topicVelocityHistory: new Map(),
      timestamp: Date.now() - 60_000,
    };

    const { signals } = analyzeCorrelationsCore(
      [],
      [{ title: 'Will Iran strike Israel?', yesPrice: 62 }],
      [],
      previous,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );

    const shift = signals.find(s => s.type === 'prediction_leads_news');
    expect(shift).toBeDefined();
    expect(shift!.data.predictionShift).toBe(22);
    expect(shift!.data.relatedTopics).toContain('iran');
  });

  it('ignores prediction moves below the shift threshold', () => {
    const rec = recorder();
    const previous: StreamSnapshot = {
      newsVelocity: new Map(),
      marketChanges: new Map(),
      predictionChanges: new Map([['Will Iran strike Israel?', 40]]),
      topicVelocityHistory: new Map(),
      timestamp: Date.now() - 60_000,
    };

    const { signals } = analyzeCorrelationsCore(
      [],
      [{ title: 'Will Iran strike Israel?', yesPrice: 42 }],
      [],
      previous,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );
    expect(signals.find(s => s.type === 'prediction_leads_news')).toBeUndefined();
  });

  it('flags a cold-start news velocity spike and keeps the history growing', () => {
    const rec = recorder();
    const previous: StreamSnapshot = {
      newsVelocity: new Map(),
      marketChanges: new Map(),
      predictionChanges: new Map(),
      topicVelocityHistory: new Map(),
      timestamp: Date.now() - 60_000,
    };

    const { signals, snapshot } = analyzeCorrelationsCore(
      [clusteredEvent({ id: 'e1', primaryTitle: 'Iran escalation deepens', sourceCount: 12 })],
      [],
      [],
      previous,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );

    const spike = signals.find(s => s.type === 'velocity_spike');
    expect(spike).toBeDefined();
    expect(spike!.data.relatedTopics).toEqual(['iran']);
    expect(spike!.data.baseline).toBe(0);
    expect(spike!.data.multiplier).toBeUndefined();
    expect(snapshot.newsVelocity.get('iran')).toBe(12);
  });

  it('does not flag velocity below the absolute threshold', () => {
    const rec = recorder();
    const previous: StreamSnapshot = {
      newsVelocity: new Map(),
      marketChanges: new Map(),
      predictionChanges: new Map(),
      topicVelocityHistory: new Map(),
      timestamp: Date.now() - 60_000,
    };

    const { signals } = analyzeCorrelationsCore(
      [clusteredEvent({ id: 'e1', primaryTitle: 'Iran talks continue', sourceCount: 2 })],
      [],
      [],
      previous,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );
    expect(signals.find(s => s.type === 'velocity_spike')).toBeUndefined();
  });

  it('reports a silent divergence for an unexplained market move', () => {
    const rec = recorder();
    const previous: StreamSnapshot = {
      newsVelocity: new Map(),
      marketChanges: new Map([['ZZZ=F', 0]]),
      predictionChanges: new Map(),
      topicVelocityHistory: new Map(),
      timestamp: Date.now() - 60_000,
    };

    const { signals } = analyzeCorrelationsCore(
      [],
      [],
      [{ symbol: 'ZZZ=F', name: 'Obscure Future', display: 'ZZZ', price: 10, change: -4.5 }],
      previous,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );

    const divergence = signals.find(s => s.type === 'silent_divergence');
    expect(divergence).toBeDefined();
    expect(divergence!.data.marketChange).toBe(-4.5);
  });

  it('ignores market moves below the move threshold', () => {
    const rec = recorder();
    const previous: StreamSnapshot = {
      newsVelocity: new Map(),
      marketChanges: new Map([['ZZZ=F', 0]]),
      predictionChanges: new Map(),
      topicVelocityHistory: new Map(),
      timestamp: Date.now() - 60_000,
    };

    const { signals } = analyzeCorrelationsCore(
      [],
      [],
      [{ symbol: 'ZZZ=F', name: 'Obscure Future', display: 'ZZZ', price: 10, change: 0.5 }],
      previous,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );
    expect(signals.find(s => s.type === 'silent_divergence')).toBeUndefined();
  });

  it('reports flow/price divergence for energy commodities without pipeline news', () => {
    const rec = recorder();
    const previous: StreamSnapshot = {
      newsVelocity: new Map(),
      marketChanges: new Map([['NG=F', 0]]),
      predictionChanges: new Map(),
      topicVelocityHistory: new Map(),
      timestamp: Date.now() - 60_000,
    };

    const { signals } = analyzeCorrelationsCore(
      [],
      [],
      [{ symbol: 'NG=F', name: 'Natural Gas', display: 'Nat Gas', price: 3, change: 4 }],
      previous,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );

    const divergence = signals.find(s => s.type === 'flow_price_divergence');
    expect(divergence).toBeDefined();
    expect(divergence!.data.relatedTopics).toEqual(['pipeline', 'Nat Gas']);
  });

  it('keeps only one signal per type and drops low-confidence ones', () => {
    const rec = recorder();
    const previous: StreamSnapshot = {
      newsVelocity: new Map(),
      marketChanges: new Map(),
      predictionChanges: new Map(),
      topicVelocityHistory: new Map(),
      timestamp: Date.now() - 60_000,
    };

    const { signals } = analyzeCorrelationsCore(
      [],
      [],
      [
        { symbol: 'AAA=F', name: 'Alpha Future', display: 'AAA', price: 1, change: 6 },
        { symbol: 'BBB=F', name: 'Beta Future', display: 'BBB', price: 1, change: 7 },
      ],
      previous,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );

    expect(signals.filter(s => s.type === 'silent_divergence')).toHaveLength(1);
    expect(signals.every(s => s.confidence >= 0.6)).toBe(true);
  });

  it('carries topic velocity history forward across runs', () => {
    const rec = recorder();
    const events = [clusteredEvent({ id: 'e1', primaryTitle: 'Iran escalation deepens', sourceCount: 4 })];

    const first = analyzeCorrelationsCore([], [], [], null, getSourceType, rec.isRecentDuplicate, rec.markSignalSeen);
    const second = analyzeCorrelationsCore(
      events,
      [],
      [],
      first.snapshot,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );
    const third = analyzeCorrelationsCore(
      events,
      [],
      [],
      second.snapshot,
      getSourceType,
      rec.isRecentDuplicate,
      rec.markSignalSeen
    );

    expect(third.snapshot.topicVelocityHistory.get('iran')).toHaveLength(2);
  });
});
