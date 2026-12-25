import type * as Sentry from '@sentry/vue';

type SentryInitOptions = NonNullable<Parameters<typeof Sentry.init>[0]>;
type SentryEvent = Parameters<NonNullable<SentryInitOptions['beforeSend']>>[0];
type SentryBreadcrumb = Parameters<NonNullable<SentryInitOptions['beforeBreadcrumb']>>[0];
type SentrySpan = Parameters<NonNullable<SentryInitOptions['beforeSendSpan']>>[0];

export const RESTRICTIVE_DATA_COLLECTION: NonNullable<SentryInitOptions['dataCollection']> = {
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
};

const SENSITIVE_DATA_KEY =
  /^(?:headers?|request_headers|response_headers|cookies?|set-cookie|body|request_body|response_body|data|query|query_string|params|fragment|authorization|auth|token|secret|password|passwd|passphrase|api[_-]?key|private[_-]?key|session|credentials?|propsData|input|inputs|output|outputs|args|arguments|variables|payload|prompt|content|raw)$/i;

const SENSITIVE_SPAN_ATTR_KEY =
  /^(?:url\.query|url\.fragment|http\.query|http\.fragment|http\.cookie|http\.referer|referer|referrer|http\.client_ip|client\.address|network\.peer\.address|user\.|enduser\.|http\.request\.header\.|http\.response\.header\.|http\.headers\.|http\.request\.body|http\.response\.body|http\.request\.cookies|http\.response\.cookies|graphql\.|gen_ai\.|mcp\.|db\.query\.parameter|db\.statement\.parameters|messaging\.message\.body)|(?:authorization|cookie|token|secret|password|passphrase|api[_.-]?key|private[_.-]?key|input|output|prompt|payload|args|arguments|variables)/i;

const URL_DATA_KEY =
  /^(?:url|from|to|location|referer|referrer|http\.url|http\.target|url\.full|navigation\.to|navigation\.from)$/i;

const PEM_PRIVATE_KEY_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g;

export function stripUrlQueryAndHash(raw: string): string {
  if (!raw || (!raw.includes('?') && !raw.includes('#'))) {
    return raw;
  }

  try {
    const parsed = new URL(raw);
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return raw.replace(/[?#].*$/, '');
  }
}

export function redactSecretValues(raw: string): string {
  return raw
    .replace(PEM_PRIVATE_KEY_PATTERN, '[Filtered PEM]')
    .replace(BEARER_TOKEN_PATTERN, 'Bearer [Filtered]')
    .replace(JWT_PATTERN, '[Filtered JWT]');
}

function scrubValue(value: unknown, key: string, depth: number): unknown {
  if (typeof value === 'string') {
    const scrubbedUrl = URL_DATA_KEY.test(key) ? stripUrlQueryAndHash(value) : value;
    return redactSecretValues(scrubbedUrl);
  }
  if (depth >= 4 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubValue(item, key, depth + 1));
  }
  const cleaned: Record<string, unknown> = {};
  for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_DATA_KEY.test(childKey)) {
      continue;
    }
    cleaned[childKey] = scrubValue(childValue, childKey, depth + 1);
  }
  return cleaned;
}

function scrubRecord(record: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (SENSITIVE_DATA_KEY.test(key)) {
      continue;
    }
    cleaned[key] = scrubValue(value, key, 0);
  }
  return cleaned;
}

export function scrubBreadcrumb(breadcrumb: SentryBreadcrumb): SentryBreadcrumb {
  if (typeof breadcrumb.message === 'string') {
    breadcrumb.message = redactSecretValues(breadcrumb.message);
  }
  if (breadcrumb.data && typeof breadcrumb.data === 'object') {
    breadcrumb.data = scrubRecord(breadcrumb.data);
  }
  return breadcrumb;
}

export function scrubEvent(event: SentryEvent): SentryEvent {
  delete event.user;
  delete event.extra;

  if (typeof event.message === 'string') {
    event.message = redactSecretValues(event.message);
  }

  if (event.exception?.values) {
    for (const exception of event.exception.values) {
      if (typeof exception.value === 'string') {
        exception.value = redactSecretValues(exception.value);
      }
    }
  }

  if (event.request) {
    delete event.request.headers;
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
    delete event.request.env;
    if (typeof event.request.url === 'string') {
      event.request.url = stripUrlQueryAndHash(event.request.url);
    }
  }

  if (event.contexts && typeof event.contexts === 'object') {
    const cleanedContexts: typeof event.contexts = {};
    for (const [contextName, contextValue] of Object.entries(event.contexts)) {
      if (contextValue && typeof contextValue === 'object') {
        cleanedContexts[contextName] = scrubRecord(contextValue);
      }
    }
    event.contexts = cleanedContexts;
  }

  if (Array.isArray(event.breadcrumbs)) {
    event.breadcrumbs = event.breadcrumbs.map((crumb) => scrubBreadcrumb(crumb));
  }

  return event;
}

export function scrubSpan(span: SentrySpan): SentrySpan {
  if (typeof span.name === 'string') {
    span.name = stripUrlQueryAndHash(span.name);
  }

  if (span.attributes && typeof span.attributes === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(span.attributes)) {
      if (SENSITIVE_SPAN_ATTR_KEY.test(key)) {
        continue;
      }
      if (typeof value === 'string' && URL_DATA_KEY.test(key)) {
        cleaned[key] = stripUrlQueryAndHash(value);
        continue;
      }
      if (typeof value === 'string') {
        cleaned[key] = redactSecretValues(value);
        continue;
      }
      cleaned[key] = value;
    }
    span.attributes = cleaned;
  }

  return span;
}
