import { describe, expect, it } from 'vitest';
import {
  RESTRICTIVE_DATA_COLLECTION,
  redactSecretValues,
  scrubBreadcrumb,
  scrubEvent,
  scrubSpan,
  stripUrlQueryAndHash,
} from './sentry-privacy';

describe('sentry-privacy', () => {
  it('explicitly disables all 11 Sentry v11 dataCollection categories', () => {
    expect(RESTRICTIVE_DATA_COLLECTION).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    });
  });

  it('strips URL query parameters and hash fragments', () => {
    expect(stripUrlQueryAndHash('https://tools.christran.io/jwt-parser?token=abc#sec')).toBe(
      'https://tools.christran.io/jwt-parser',
    );
    expect(stripUrlQueryAndHash('/base64?input=secret#frag')).toBe('/base64');
  });

  it('redacts PEM private keys, bearer tokens, and JWTs', () => {
    const sampleJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123';
    const samplePem = '-----BEGIN PRIVATE KEY-----\nMIIEvA==\n-----END PRIVATE KEY-----';
    expect(redactSecretValues(`Authorization: Bearer secret-tok ${sampleJwt}`)).toBe(
      'Authorization: Bearer [Filtered] [Filtered JWT]',
    );
    expect(redactSecretValues(samplePem)).toBe('[Filtered PEM]');
  });

  it('scrubs user, extra, request PII, contexts, and breadcrumbs from events', () => {
    const sampleJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123';
    const event = scrubEvent({
      type: undefined,
      user: { id: '123', email: 'a@b.com' },
      extra: { pastedJson: '{"secret":"value"}' },
      message: `Failed parsing ${sampleJwt}`,
      exception: {
        values: [{ type: 'Error', value: `Invalid token Bearer secret-tok ${sampleJwt}` }],
      },
      request: {
        url: 'https://tools.christran.io/jwt?token=abc#hash',
        headers: { authorization: 'Bearer secret' },
        cookies: { sid: 'abc' },
        data: { input: 'secret' },
        query_string: 'token=abc',
        env: { SECRET: 'value' },
        method: 'POST',
      },
      contexts: {
        vue: {
          componentName: 'JwtParser',
          propsData: { modelValue: sampleJwt },
        },
      },
      breadcrumbs: [
        {
          category: 'console',
          message: `Token ${sampleJwt}`,
          data: {
            arguments: ['secret-input'],
            url: 'https://tools.christran.io/jwt?token=abc',
            status_code: 200,
          },
        },
      ],
    });

    expect(event.user).toBeUndefined();
    expect(event.extra).toBeUndefined();
    expect(event.message).toBe('Failed parsing [Filtered JWT]');
    expect(event.exception?.values?.[0]?.value).toBe('Invalid token Bearer [Filtered] [Filtered JWT]');
    expect(event.request).toEqual({
      url: 'https://tools.christran.io/jwt',
      method: 'POST',
    });
    expect(event.contexts?.vue).toEqual({ componentName: 'JwtParser' });
    expect(event.breadcrumbs?.[0]).toEqual({
      category: 'console',
      message: 'Token [Filtered JWT]',
      data: {
        url: 'https://tools.christran.io/jwt',
        status_code: 200,
      },
    });
  });

  it('scrubs breadcrumbs directly', () => {
    const crumb = scrubBreadcrumb({
      category: 'fetch',
      data: {
        url: 'https://tools.christran.io/api?key=123#hash',
        payload: 'secret',
        input: 'secret',
        status_code: 200,
      },
    });
    expect(crumb.data).toEqual({
      url: 'https://tools.christran.io/api',
      status_code: 200,
    });
  });

  it('scrubs sensitive attributes and query strings from spans', () => {
    const span = scrubSpan({
      trace_id: 't1',
      span_id: 's1',
      name: 'GET /jwt?token=abc#top',
      start_timestamp: 1,
      status: 'ok',
      is_segment: true,
      attributes: {
        'url.full': 'https://tools.christran.io/jwt?token=abc#top',
        'url.query': 'token=abc',
        'http.request.header.cookie': 'sid=1',
        'mcp.tool.arguments': '{"secret":1}',
        'gen_ai.prompt': 'secret',
        'http.response.status_code': 200,
      },
    });
    expect(span.name).toBe('GET /jwt');
    expect(span.attributes).toEqual({
      'url.full': 'https://tools.christran.io/jwt',
      'http.response.status_code': 200,
    });
  });
});
