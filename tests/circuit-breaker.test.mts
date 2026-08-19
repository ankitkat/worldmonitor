import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  CircuitBreaker,
  createCircuitBreaker,
  getCircuitBreakerStatus,
  isCircuitBreakerOnCooldown,
  getCircuitBreakerCooldownInfo,
  removeCircuitBreaker,
  clearAllCircuitBreakers,
} from '../src/utils/circuit-breaker.ts';

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

describe('CircuitBreaker.execute caching', () => {
  it('calls the fetcher once and serves the cached value within TTL', async () => {
    const breaker = new CircuitBreaker<number>({ name: 'cache-hit', cacheTtlMs: 5_000 });
    let calls = 0;
    const fn = async () => { calls++; return calls; };

    assert.equal(await breaker.execute(fn, 0), 1);
    assert.equal(await breaker.execute(fn, 0), 1);
    assert.equal(calls, 1);
    assert.equal(breaker.getDataState().mode, 'cached');
  });

  it('reports live mode on the first successful fetch', async () => {
    const breaker = new CircuitBreaker<string>({ name: 'live-mode', cacheTtlMs: 5_000 });
    await breaker.execute(async () => 'fresh', 'default');

    const state = breaker.getDataState();
    assert.equal(state.mode, 'live');
    assert.equal(state.offline, false);
    assert.ok(state.timestamp !== null);
  });

  it('returns the default value and records a failure when the fetcher throws', async () => {
    const breaker = new CircuitBreaker<string[]>({ name: 'fetch-fails', maxFailures: 5 });
    const result = await breaker.execute(async () => { throw new Error('boom'); }, []);

    assert.deepEqual(result, []);
    assert.equal(breaker.getDataState().mode, 'unavailable');
    assert.equal(breaker.isOnCooldown(), false);
  });

  it('refetches after the TTL expires', async () => {
    const breaker = new CircuitBreaker<number>({ name: 'ttl-expiry', cacheTtlMs: 10 });
    let calls = 0;
    const fn = async () => { calls++; return calls; };

    assert.equal(await breaker.execute(fn, 0), 1);
    await sleep(25);
    // Stale cache is served immediately while a background refresh runs (SWR).
    assert.equal(await breaker.execute(fn, 0), 1);
    await sleep(25);
    assert.equal(calls, 2);
    assert.equal(breaker.getCachedOrDefault(0), 2, 'background refresh replaced the cached value');
  });

  it('skips stale-while-revalidate when caching is disabled', async () => {
    const breaker = new CircuitBreaker<number>({ name: 'no-cache', cacheTtlMs: 0 });
    let calls = 0;
    const fn = async () => { calls++; return calls; };

    assert.equal(await breaker.execute(fn, 0), 1);
    assert.equal(await breaker.execute(fn, 0), 2);
    assert.equal(calls, 2);
  });

  it('coalesces concurrent background refreshes into one fetch', async () => {
    const breaker = new CircuitBreaker<number>({ name: 'swr-coalesce', cacheTtlMs: 10 });
    let calls = 0;
    const fn = async () => { calls++; await sleep(20); return calls; };

    await breaker.execute(fn, 0);
    await sleep(25);
    const [a, b, c] = await Promise.all([
      breaker.execute(fn, 0),
      breaker.execute(fn, 0),
      breaker.execute(fn, 0),
    ]);

    assert.deepEqual([a, b, c], [1, 1, 1]);
    assert.equal(calls, 2);
  });
});

describe('CircuitBreaker cooldown', () => {
  it('opens the circuit once maxFailures is reached', async () => {
    const breaker = new CircuitBreaker<number>({ name: 'cooldown-open', maxFailures: 2, cooldownMs: 1_000, cacheTtlMs: 0 });
    let calls = 0;
    const fn = async () => { calls++; throw new Error('nope'); };

    await breaker.execute(fn, -1);
    await breaker.execute(fn, -1);
    assert.equal(breaker.isOnCooldown(), true);
    assert.ok(breaker.getCooldownRemaining() > 0);

    assert.equal(await breaker.execute(fn, -1), -1);
    assert.equal(calls, 2, 'no fetch attempted while on cooldown');
    assert.match(breaker.getStatus(), /temporarily unavailable/);
  });

  it('serves cached data while on cooldown', async () => {
    const breaker = new CircuitBreaker<string>({ name: 'cooldown-cached', maxFailures: 1, cooldownMs: 1_000, cacheTtlMs: 5_000 });
    await breaker.execute(async () => 'good', 'default');
    breaker.recordFailure('forced');

    assert.equal(breaker.isOnCooldown(), true);
    assert.equal(await breaker.execute(async () => 'never', 'default'), 'good');
    assert.equal(breaker.getDataState().mode, 'cached');
  });

  it('closes the circuit and resets failures after the cooldown elapses', async () => {
    const breaker = new CircuitBreaker<number>({ name: 'cooldown-reset', maxFailures: 1, cooldownMs: 20, cacheTtlMs: 0 });
    breaker.recordFailure('forced');
    assert.equal(breaker.isOnCooldown(), true);

    await sleep(30);
    assert.equal(breaker.isOnCooldown(), false);
    assert.equal(breaker.getCooldownRemaining(), 0);
    assert.equal(breaker.getStatus(), 'ok');
    assert.equal(await breaker.execute(async () => 7, 0), 7);
  });

  it('clears the cooldown on a successful fetch', async () => {
    const breaker = new CircuitBreaker<number>({ name: 'success-resets', maxFailures: 3, cooldownMs: 1_000, cacheTtlMs: 0 });
    breaker.recordFailure('one');
    breaker.recordFailure('two');
    breaker.recordSuccess(42);

    assert.equal(breaker.isOnCooldown(), false);
    breaker.recordFailure('three');
    assert.equal(breaker.isOnCooldown(), false, 'failure counter restarted after success');
  });
});

describe('CircuitBreaker cache accessors', () => {
  it('getCached honours the TTL while getCachedOrDefault ignores it', async () => {
    const breaker = new CircuitBreaker<number>({ name: 'accessors', cacheTtlMs: 10 });
    breaker.recordSuccess(5);

    assert.equal(breaker.getCached(), 5);
    await sleep(25);
    assert.equal(breaker.getCached(), null);
    assert.equal(breaker.getCachedOrDefault(-1), 5);
  });

  it('getCachedOrDefault returns the default with an empty cache', () => {
    const breaker = new CircuitBreaker<number>({ name: 'empty-cache' });
    assert.equal(breaker.getCached(), null);
    assert.equal(breaker.getCachedOrDefault(-1), -1);
  });

  it('clearCache drops cached data so the next execute refetches', async () => {
    const breaker = new CircuitBreaker<number>({ name: 'clear-cache', cacheTtlMs: 5_000 });
    let calls = 0;
    const fn = async () => { calls++; return calls; };

    await breaker.execute(fn, 0);
    breaker.clearCache();

    assert.equal(breaker.getCached(), null);
    assert.equal(await breaker.execute(fn, 0), 2);
    assert.equal(calls, 2);
  });

  it('getDataState returns a copy that callers cannot mutate', async () => {
    const breaker = new CircuitBreaker<number>({ name: 'state-copy', cacheTtlMs: 5_000 });
    await breaker.execute(async () => 1, 0);

    const state = breaker.getDataState();
    state.mode = 'unavailable';
    assert.equal(breaker.getDataState().mode, 'live');
  });
});

describe('circuit breaker registry', () => {
  beforeEach(() => { clearAllCircuitBreakers(); });

  it('exposes status for every registered breaker', () => {
    createCircuitBreaker<number>({ name: 'alpha' });
    const beta = createCircuitBreaker<number>({ name: 'beta', maxFailures: 1, cooldownMs: 1_000 });
    beta.recordFailure('down');

    const status = getCircuitBreakerStatus();
    assert.equal(status.alpha, 'ok');
    assert.match(status.beta, /temporarily unavailable/);
  });

  it('reports cooldown state by name', () => {
    const breaker = createCircuitBreaker<number>({ name: 'gamma', maxFailures: 1, cooldownMs: 1_000 });
    assert.equal(isCircuitBreakerOnCooldown('gamma'), false);

    breaker.recordFailure('down');
    assert.equal(isCircuitBreakerOnCooldown('gamma'), true);

    const info = getCircuitBreakerCooldownInfo('gamma');
    assert.equal(info.onCooldown, true);
    assert.ok(info.remainingSeconds > 0);
  });

  it('treats unknown names as healthy', () => {
    assert.equal(isCircuitBreakerOnCooldown('missing'), false);
    assert.deepEqual(getCircuitBreakerCooldownInfo('missing'), { onCooldown: false, remainingSeconds: 0 });
  });

  it('removeCircuitBreaker unregisters a single breaker', () => {
    createCircuitBreaker<number>({ name: 'delta' });
    removeCircuitBreaker('delta');
    assert.deepEqual(Object.keys(getCircuitBreakerStatus()), []);
  });
});
