import type {
  ServerContext,
  ListIranEventsRequest,
  ListIranEventsResponse,
} from '../../../../src/generated/server/worldmonitor/conflict/v1/service_server';

import { getCachedJson } from '../../../_shared/redis';
import { logEmptyResult, logHandlerFailure } from '../../../_shared/observability';
import { markNoCacheResponse } from '../../../_shared/response-headers';

const SCOPE = 'conflict:list-iran-events';
const REDIS_KEY = 'conflict:iran-events:v1';

export async function listIranEvents(
  ctx: ServerContext,
  _req: ListIranEventsRequest,
): Promise<ListIranEventsResponse> {
  try {
    const cached = await getCachedJson(REDIS_KEY);
    if (cached && typeof cached === 'object' && 'events' in (cached as Record<string, unknown>)) {
      return cached as ListIranEventsResponse;
    }
    logEmptyResult(SCOPE, `no scraped payload at "${REDIS_KEY}"`);
    markNoCacheResponse(ctx.request);
    return { events: [], scrapedAt: '0' };
  } catch (err) {
    logHandlerFailure(SCOPE, err);
    markNoCacheResponse(ctx.request);
    return { events: [], scrapedAt: '0' };
  }
}
