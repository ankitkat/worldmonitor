import type { ClusteredEvent } from '@/types';
import { inferHubsFromTitle, type TechHubLocation } from './tech-hub-index';
import { aggregateHubActivity } from '@/utils/hub-activity';

export interface TechHubActivity {
  hubId: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  tier: 'mega' | 'major' | 'emerging';
  activityLevel: 'high' | 'elevated' | 'low';
  score: number;
  newsCount: number;
  hasBreaking: boolean;
  topStories: Array<{ title: string; link: string }>;
  trend: 'rising' | 'stable' | 'falling';
  matchedKeywords: string[];
}

const TIER_BONUS: Record<string, number> = {
  mega: 15,
  major: 8,
  emerging: 0,
};

export function aggregateTechActivity(clusters: ClusteredEvent[]): TechHubActivity[] {
  return aggregateHubActivity<TechHubLocation, TechHubActivity>(clusters, {
    inferHubs: inferHubsFromTitle,
    getRawScore: (acc) => acc.clusters.length * 10 +
      (acc.hasBreaking ? 20 : 0) +
      acc.totalVelocity * 3 +
      (TIER_BONUS[acc.hub.tier] || 0),
    mapActivity: ({ hubId, accumulator: acc, score }) => {
      const newsCount = acc.clusters.length;
      const activityLevel = score >= 70 || acc.hasBreaking
        ? 'high'
        : score >= 40 ? 'elevated' : 'low';
      const topStories = acc.clusters
        .slice(0, 3)
        .map(c => ({ title: c.primaryTitle, link: c.primaryLink }));
      const trend = acc.totalVelocity > 2
        ? 'rising'
        : acc.totalVelocity < 0.5 && newsCount > 1 ? 'falling' : 'stable';

      return {
        hubId,
        name: acc.hub.name,
        city: acc.hub.city,
        country: acc.hub.country,
        lat: acc.hub.lat,
        lon: acc.hub.lon,
        tier: acc.hub.tier,
        activityLevel,
        score,
        newsCount,
        hasBreaking: acc.hasBreaking,
        topStories,
        trend,
        matchedKeywords: Array.from(acc.matchedKeywords),
      };
    },
  });
}

export function getTopActiveHubs(clusters: ClusteredEvent[], limit = 10): TechHubActivity[] {
  return aggregateTechActivity(clusters).slice(0, limit);
}

export function getHubActivity(hubId: string, clusters: ClusteredEvent[]): TechHubActivity | undefined {
  const activities = aggregateTechActivity(clusters);
  return activities.find(a => a.hubId === hubId);
}
