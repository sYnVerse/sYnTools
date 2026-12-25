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

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object') {
    return false;
  }
  return value !== null;
}

function hasUrlQueryOrHash(raw: string): boolean {
  return /[?#]/.test(raw);
}

function scrubOptionalUrl(value: string | undefined): string | undefined {
  return typeof value === 'string' ? stripUrlQueryAndHash(value) : value;
}

function scrubOptionalSecret(value: string | undefined): string | undefined {
  return typeof value === 'string' ? redactSecretValues(value) : value;
}

export function stripUrlQueryAndHash(raw: string): string {
  if (!raw) {
    return raw;
  }
  if (!hasUrlQueryOrHash(raw)) {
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

function scrubStringByKey(value: string, key: string): string {
  const scrubbedUrl = URL_DATA_KEY.test(key) ? stripUrlQueryAndHash(value) : value;
  return redactSecretValues(scrubbedUrl);
}

function scrubRecordEntry(
  entry: [string, unknown],
  depth: number,
): [string, unknown] | null {
  const [childKey, childValue] = entry;
  if (SENSITIVE_DATA_KEY.test(childKey)) {
    return null;
  }
  return [childKey, scrubValue(childValue, childKey, depth)];
}

function scrubObjectValue(
  record: Record<string, unknown>,
  depth: number,
): Record<string, unknown> {
  const entries = Object.entries(record)
    .map((entry) => scrubRecordEntry(entry, depth))
    .filter((entry): entry is [string, unknown] => entry !== null);
  return Object.fromEntries(entries);
}

function scrubArrayValue(items: unknown[], key: string, depth: number): unknown[] {
  return items.map((item) => scrubValue(item, key, depth));
}

function scrubValue(value: unknown, key: string, depth: number): unknown {
  if (typeof value === 'string') {
    return scrubStringByKey(value, key);
  }
  if (depth >= 4) {
    return value;
  }
  if (Array.isArray(value)) {
    return scrubArrayValue(value, key, depth + 1);
  }
  if (isRecord(value)) {
    return scrubObjectValue(value, depth + 1);
  }
  return value;
}

function scrubRecord(record: Record<string, unknown>): Record<string, unknown> {
  return scrubObjectValue(record, 0);
}

export function scrubBreadcrumb(breadcrumb: SentryBreadcrumb): SentryBreadcrumb {
  breadcrumb.message = scrubOptionalSecret(breadcrumb.message);
  if (isRecord(breadcrumb.data)) {
    breadcrumb.data = scrubRecord(breadcrumb.data);
  }
  return breadcrumb;
}

function scrubExceptionValues(exception: SentryEvent['exception']): void {
  exception?.values?.forEach((item) => {
    item.value = scrubOptionalSecret(item.value);
  });
}

function scrubRequest(request: SentryEvent['request']): void {
  if (!request) {
    return;
  }
  delete request.headers;
  delete request.cookies;
  delete request.data;
  delete request.query_string;
  delete request.env;
  request.url = scrubOptionalUrl(request.url);
}

function scrubContextEntry(
  entry: [string, unknown],
): [string, Record<string, unknown>] | null {
  const [contextName, contextValue] = entry;
  if (!isRecord(contextValue)) {
    return null;
  }
  return [contextName, scrubRecord(contextValue)];
}

function scrubContexts(
  contexts: NonNullable<SentryEvent['contexts']>,
): NonNullable<SentryEvent['contexts']> {
  const entries = Object.entries(contexts)
    .map(scrubContextEntry)
    .filter((entry): entry is [string, Record<string, unknown>] => entry !== null);
  return Object.fromEntries(entries);
}

export function scrubEvent(event: SentryEvent): SentryEvent {
  delete event.user;
  delete event.extra;
  event.message = scrubOptionalSecret(event.message);
  scrubExceptionValues(event.exception);
  scrubRequest(event.request);

  if (isRecord(event.contexts)) {
    event.contexts = scrubContexts(event.contexts);
  }
  event.breadcrumbs = event.breadcrumbs?.map(scrubBreadcrumb);

  return event;
}

function scrubSpanAttributeValue(key: string, value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  return scrubStringByKey(value, key);
}

function scrubSpanEntry(entry: [string, unknown]): [string, unknown] | null {
  const [key, value] = entry;
  if (SENSITIVE_SPAN_ATTR_KEY.test(key)) {
    return null;
  }
  return [key, scrubSpanAttributeValue(key, value)];
}

function scrubSpanAttributes(
  attributes: Record<string, unknown>,
): Record<string, unknown> {
  const entries = Object.entries(attributes)
    .map(scrubSpanEntry)
    .filter((entry): entry is [string, unknown] => entry !== null);
  return Object.fromEntries(entries);
}

export function scrubSpan(span: SentrySpan): SentrySpan {
  span.name = scrubOptionalUrl(span.name) ?? span.name;
  if (isRecord(span.attributes)) {
    span.attributes = scrubSpanAttributes(span.attributes);
  }
  return span;
}
