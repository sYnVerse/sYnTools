import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { createHead } from '@vueuse/head';
import { LoadingPlugin } from 'vue-loading-overlay';
import * as Sentry from '@sentry/vue';
import {
  RESTRICTIVE_DATA_COLLECTION,
  scrubBreadcrumb,
  scrubEvent,
  scrubSpan,
} from '@/utils/sentry-privacy';

import { installAbortSignalPolyfill } from 'abort-signal-polyfill';

import { hideSplashScreen } from 'vite-plugin-splash-screen/runtime';

import shadow from 'vue-shadow-dom';
import { appBaseUrl } from '@/utils/base-url';
import '@/utils/json5-bigint';
import '@/utils/json5-bignum';

import Vue3Katex from 'vue3-katex';
import 'katex/dist/katex.min.css';

import 'virtual:uno.css';

import { naive } from './plugins/naive.plugin';

import App from './App.vue';
import router from './router';
import { i18nPlugin } from './plugins/i18n.plugin';
import { toolsSettings } from './tools-settings';

import store from './tools/pomodoro-timer/app/store';

const RECOVERY_COOLDOWN_KEY = 'syntools-recovery-ts';
const RECOVERY_COOLDOWN_MS = 60000;

window.addEventListener('vite:preloadError', (event: Event) => {
  console.error('Vite preload error, forcing page reload:', event);
  event.preventDefault(); // Prevent the original error from being thrown again
  // Deferred: Firefox also fires this event for preloads cancelled by a user
  // navigation, and an immediate reload would race (and abort) that navigation.
  // If the page is really navigating away, its timers die with it and no reload
  // happens; on a genuine chunk-load failure the reload still runs.
  // Guard with the same sessionStorage cooldown used in index.html so a 429 or
  // transient network error cannot trigger a reload loop.
  setTimeout(() => {
    try {
      const last = Number(sessionStorage.getItem(RECOVERY_COOLDOWN_KEY) || 0);
      if (last && Date.now() - last <= RECOVERY_COOLDOWN_MS) {
        return;
      }
      sessionStorage.setItem(RECOVERY_COOLDOWN_KEY, String(Date.now()));
    } catch {
      return;
    }
    window.location.reload();
  }, 100);
});

installAbortSignalPolyfill();

// Not `registerSW()` from virtual:pwa-register. With a relative build base it hands
// workbox-window a relative `./sw.js`, and while the browser resolves that against our
// `<base href>` correctly, workbox-window's own bookkeeping resolves it against
// `location.href` instead (urlsMatch() in workbox-window). On a route one level deeper
// than the app root the two disagree, workbox mistakes its own worker for an external one
// and reloads the page under the user. Every route is a single segment today, so nothing
// is broken right now; registering by absolute URL just takes the trap away.
//
// What that costs us is the update handling `registerType: 'autoUpdate'` would have wired
// up, so it is reimplemented below.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // The worker calls skipWaiting()/clientsClaim() (see vite.config.ts), so a newly deployed
  // one takes over this page while it is still showing the previous build. Reload when that
  // happens -- otherwise the tab keeps running the old bundle until it navigates, and any
  // lazily imported chunk it reaches for has already been swept from the cache. A first
  // install claims the page too, and must not reload: only a *replacement* means the page
  // and its worker have diverged.
  // If index.html already wired the controllerchange listener for an existing
  // controller, skip attaching a second one here to avoid double-reloading.
  const win = window as unknown as { __SYNTOOLS_SW_CONTROLLER_RELOAD__?: boolean };
  if (!win.__SYNTOOLS_SW_CONTROLLER_RELOAD__) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloading) {
        reloading = true;
        window.location.reload();
      }
    });
  }

  const registerServiceWorker = () => {
    navigator.serviceWorker
      .register(`${appBaseUrl}sw.js`, { scope: appBaseUrl })
      .catch((error) => console.error('Service worker registration failed:', error));
  };

  // Registering competes with the page's own loading, so it waits for `load` -- but this
  // module sits behind top-level awaits (the config fetches in tools-settings.ts and
  // tools/index.ts), so `load` has usually fired long before we get here and waiting for
  // it again would mean never registering at all.
  if (document.readyState === 'complete') {
    registerServiceWorker();
  } else {
    window.addEventListener('load', registerServiceWorker, { once: true });
  }
}

const app = createApp(App);

const sentryDsn = import.meta.env.VITE_SENTRY_DSN;
if (sentryDsn) {
  Sentry.init({
    app,
    dsn: sentryDsn,
    enabled: Boolean(sentryDsn),
    environment: import.meta.env.MODE,
    integrations: [
      Sentry.browserTracingIntegration({ router }),
      Sentry.replayIntegration({
        maskAllText: true,
        maskAllInputs: true,
        blockAllMedia: true,
        networkCaptureBodies: false,
      }),
    ],
    tracesSampleRate: import.meta.env.DEV ? 1.0 : 0.1,
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0,
    // Privacy-first client-side tools: explicitly disable all Sentry v11
    // dataCollection categories (keep frameContextLines default 5) and scrub
    // user info, request headers/cookies/bodies/query params, URL queries/hashes,
    // and tool inputs/secrets.
    dataCollection: RESTRICTIVE_DATA_COLLECTION,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
    beforeSendSpan: (span) => scrubSpan(span),
  });
}

app.config.globalProperties.$itToolsSettings = toolsSettings;

app.use(LoadingPlugin);
app.use(createPinia());
app.use(createHead());
app.use(i18nPlugin);
app.use(router);
app.use(naive);
app.use(shadow);
app.use(store, 'pomodoro-store');
app.use(Vue3Katex);

app.mount('#app');

(window as unknown as { __SYNTOOLS_BOOTED__?: boolean }).__SYNTOOLS_BOOTED__ = true;

// Hide the inlined splash once the app shell and router are ready (PWA-safe).
router.isReady().then(() => {
  hideSplashScreen();
}).catch(() => {
  hideSplashScreen();
});
