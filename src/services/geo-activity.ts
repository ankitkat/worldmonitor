import type { ClusteredEvent } from '@/types';
import { inferGeoHubsFromTitle, type GeoHubLocation } from './geo-hub-index';
import { aggregateHubActivity } from '@/utils/hub-activity';

export interface GeoHubActivity {
  hubId: string;
  name: string;
  region: string;
  country: string;
  lat: number;
  lon: number;
  type: 'capital' | 'conflict' | 'strategic' | 'organization';
  tier: 'critical' | 'major' | 'notable';
  activityLevel: 'high' | 'elevated' | 'low';
  score: number;
  newsCount: number;
  hasBreaking: boolean;
  topStories: Array<{ title: string; link: string }>;
  trend: 'rising' | 'stable' | 'falling';
  matchedKeywords: string[];
}

const TIER_BONUS: Record<string, number> = {
  critical: 20,
  major: 10,
  notable: 0,
};

const TYPE_BONUS: Record<string, number> = {
  conflict: 15,
  strategic: 10,
  capital: 5,
  organization: 5,
};

export function aggregateGeoActivity(clusters: ClusteredEvent[]): GeoHubActivity[] {
  return aggregateHubActivity<GeoHubLocation, GeoHubActivity>(clusters, {
    inferHubs: inferGeoHubsFromTitle,
    getRawScore: (acc) => {
      const tierBonus = TIER_BONUS[acc.hub.tier] || 0;
      const typeBonus = TYPE_BONUS[acc.hub.type] || 0;
      return acc.clusters.length * 10 +
        (acc.hasBreaking ? 25 : 0) +
        acc.totalVelocity * 3 +
        tierBonus +
        typeBonus;
    },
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
        region: acc.hub.region,
        country: acc.hub.country,
        lat: acc.hub.lat,
        lon: acc.hub.lon,
        type: acc.hub.type,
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

export function getTopActiveGeoHubs(clusters: ClusteredEvent[], limit = 10): GeoHubActivity[] {
  return aggregateGeoActivity(clusters).slice(0, limit);
}

export function getGeoHubActivity(hubId: string, clusters: ClusteredEvent[]): GeoHubActivity | undefined {
  const activities = aggregateGeoActivity(clusters);
  return activities.find(a => a.hubId === hubId);
}
