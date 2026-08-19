import type { ClusteredEvent } from '@/types';

export interface HubActivityAccumulator<THub> {
  hub: THub;
  clusters: ClusteredEvent[];
  matchedKeywords: Set<string>;
  totalVelocity: number;
  hasBreaking: boolean;
}

export interface HubActivityMatch<THub> {
  hubId: string;
  hub: THub;
  confidence: number;
  matchedKeyword: string;
}

export interface HubActivityResult<THub> {
  hubId: string;
  accumulator: HubActivityAccumulator<THub>;
  score: number;
}

export interface HubActivityOptions<THub, TActivity extends { score: number }> {
  inferHubs: (title: string) => Array<HubActivityMatch<THub>>;
  getRawScore: (accumulator: HubActivityAccumulator<THub>) => number;
  mapActivity: (result: HubActivityResult<THub>) => TActivity;
}

export function aggregateHubActivity<THub, TActivity extends { score: number }>(
  clusters: ClusteredEvent[],
  options: HubActivityOptions<THub, TActivity>,
): TActivity[] {
  const hubAccumulators = new Map<string, HubActivityAccumulator<THub>>();

  for (const cluster of clusters) {
    for (const match of options.inferHubs(cluster.primaryTitle)) {
      if (match.confidence < 0.5) continue;

      let accumulator = hubAccumulators.get(match.hubId);
      if (!accumulator) {
        accumulator = {
          hub: match.hub,
          clusters: [],
          matchedKeywords: new Set(),
          totalVelocity: 0,
          hasBreaking: false,
        };
        hubAccumulators.set(match.hubId, accumulator);
      }

      accumulator.clusters.push(cluster);
      accumulator.matchedKeywords.add(match.matchedKeyword);
      if (cluster.velocity?.sourcesPerHour) {
        accumulator.totalVelocity += cluster.velocity.sourcesPerHour;
      }
      if (cluster.isAlert) {
        accumulator.hasBreaking = true;
      }
    }
  }

  const rawScores: Array<{ hubId: string; accumulator: HubActivityAccumulator<THub>; rawScore: number }> = [];
  let maxRawScore = 0;
  for (const [hubId, accumulator] of hubAccumulators) {
    const rawScore = options.getRawScore(accumulator);
    rawScores.push({ hubId, accumulator, rawScore });
    maxRawScore = Math.max(maxRawScore, rawScore);
  }

  const activities = rawScores.map(({ hubId, accumulator, rawScore }) => options.mapActivity({
    hubId,
    accumulator,
    score: maxRawScore > 0 ? Math.round((rawScore / maxRawScore) * 100) : 0,
  }));

  return activities.sort((a, b) => b.score - a.score);
}
