import { strict as assert } from 'node:assert';
import test from 'node:test';
import handler from './story.js';

function renderStory({ userAgent = 'Mozilla/5.0', host = 'worldmonitor.app' } = {}) {
  const req = {
    url: '/api/story?c=US&t=ciianalysis',
    headers: { host, 'user-agent': userAgent },
  };

  let statusCode = 0;
  let body = '';
  const headers = {};

  const res = {
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = String(value);
    },
    writeHead(code, responseHeaders) {
      statusCode = code;
      Object.assign(headers, responseHeaders);
    },
    end() {},
    status(code) {
      statusCode = code;
      return this;
    },
    send(payload) {
      body = String(payload);
    },
  };

  handler(req, res);
  return { statusCode, body, headers };
}

test('falls back to the canonical host for spoofed redirect hosts', () => {
  const response = renderStory({ host: 'attacker.example' });

  assert.equal(response.statusCode, 302);
  assert.equal(response.headers.Location, 'https://worldmonitor.app/?c=US&t=ciianalysis');
  assert.equal(response.headers.Location.includes('attacker.example'), false);
});

test('falls back to the canonical host for spoofed bot HTML hosts', () => {
  const response = renderStory({
    host: 'attacker.example',
    userAgent: 'Twitterbot',
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.includes('attacker.example'), false);
  assert.equal(response.body.includes('https://worldmonitor.app/api/og-story'), true);
  assert.equal(response.body.includes('https://worldmonitor.app/api/story'), true);
});
