import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, config } from './config.js';

let browserQueue = Promise.resolve();
let activeContext = null;

export const SESSION_COOKIES_PATH = path.join(DATA_DIR, 'session-cookies.json');

const PORTAL_COOKIE_DOMAINS = [
  'computrabajo.com',
  'elempleo.com',
  'magneto365.com',
  'mitrabajo.co',
  'getonbrd.com',
];

function isPortalCookie(cookie) {
  const domain = String(cookie?.domain || '').toLowerCase().replace(/^\./, '');
  return PORTAL_COOKIE_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

async function loadPlaywright() {
  try {
    const mod = await import('playwright-core');
    return mod.chromium;
  } catch {
    throw new Error(
      'playwright-core no está instalado. En tu PC ejecuta "npm install playwright-core" para habilitar sesiones y auto-postulación.',
    );
  }
}

export async function saveSessionCookies(context) {
  const all = await context.cookies();
  const portalCookies = all.filter((c) => isPortalCookie(c));
  if (portalCookies.length === 0) return 0;

  let existing = [];
  if (fs.existsSync(SESSION_COOKIES_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(SESSION_COOKIES_PATH, 'utf8'));
      if (Array.isArray(parsed)) existing = parsed;
    } catch {
      existing = [];
    }
  }

  const merged = new Map();
  for (const c of [...existing, ...portalCookies]) {
    if (c?.name && c?.domain) {
      merged.set(`${c.domain}|${c.path || '/'}|${c.name}`, c);
    }
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SESSION_COOKIES_PATH, JSON.stringify([...merged.values()], null, 2), {
    mode: 0o600,
  });
  return merged.size;
}

export async function restoreSessionCookies(context) {
  if (!fs.existsSync(SESSION_COOKIES_PATH)) return 0;
  try {
    const raw = JSON.parse(fs.readFileSync(SESSION_COOKIES_PATH, 'utf8'));
    if (!Array.isArray(raw)) return 0;
    const valid = raw.filter(
      (c) => c && typeof c.name === 'string' && typeof c.value === 'string' && typeof c.domain === 'string',
    );
    if (valid.length > 0) await context.addCookies(valid);
    return valid.length;
  } catch {
    return 0;
  }
}

export function withBrowserLock(fn) {
  const run = browserQueue.then(() => fn());
  browserQueue = run.catch(() => {});
  return run;
}

export async function withBrowserContext(fn, options = {}) {
  return withBrowserLock(async () => {
    const chromium = await loadPlaywright();
    fs.mkdirSync(config.browserProfileDir, { recursive: true });
    const context = await chromium.launchPersistentContext(config.browserProfileDir, {
      executablePath: config.browserPath,
      headless: options.headless ?? config.headlessBrowser,
      viewport: { width: 1366, height: 820 },
      locale: 'es-CO',
      args: ['--no-first-run', '--no-default-browser-check'],
    });
    activeContext = context;
    try {
      await restoreSessionCookies(context);
      return await fn(context);
    } finally {
      activeContext = null;
      await context.close().catch(() => {});
    }
  });
}

export async function closeActiveBrowser() {
  if (activeContext) {
    await activeContext.close().catch(() => {});
    activeContext = null;
  }
}

/**
 * Detects visible CAPTCHA or Cloudflare gates without ever attempting to bypass them.
 */
export async function detectHumanChallenge(page) {
  try {
    const url = page.url();
    const title = await page.title().catch(() => '');
    const info = await page
      .evaluate(() => {
        const isVisible = (el) => {
          if (!el) return false;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
            return false;
          }
          const rect = el.getBoundingClientRect();
          return rect.width > 10 && rect.height > 10;
        };

        const bodyText = (document.body?.innerText || '').slice(0, 4000);
        const visibleIframes = Array.from(document.querySelectorAll('iframe'))
          .filter(isVisible)
          .map((el) => (el.getAttribute('src') || '').toLowerCase());
        const visibleRecaptcha =
          visibleIframes.some((src) => src.includes('recaptcha') && !src.includes('size=invisible')) ||
          Array.from(document.querySelectorAll('.g-recaptcha')).some(isVisible);
        const visibleHcaptcha =
          visibleIframes.some((src) => src.includes('hcaptcha')) ||
          Array.from(document.querySelectorAll('.h-captcha')).some(isVisible);
        const hasTurnstile = Boolean(
          document.querySelector('input[name="cf-turnstile-response"], .cf-turnstile'),
        );
        return { bodyText, visibleRecaptcha, visibleHcaptcha, hasTurnstile };
      })
      .catch(() => ({
        bodyText: '',
        visibleRecaptcha: false,
        visibleHcaptcha: false,
        hasTurnstile: false,
      }));

    const combined = `${url}\n${title}\n${info.bodyText}`.toLowerCase();
    if (
      info.hasTurnstile ||
      combined.includes('challenges.cloudflare.com') ||
      combined.includes('just a moment') ||
      combined.includes('verify you are human') ||
      combined.includes('checking your browser')
    ) {
      return { blocked: true, reason: 'Cloudflare / verificación humana detectada' };
    }
    if (info.visibleRecaptcha) return { blocked: true, reason: 'reCAPTCHA visible detectado' };
    if (info.visibleHcaptcha) return { blocked: true, reason: 'hCaptcha visible detectado' };

    return { blocked: false, reason: null };
  } catch {
    return { blocked: false, reason: null };
  }
}
