import fs from 'node:fs';
import path from 'node:path';
import { SCREENSHOTS_DIR } from './config.js';
import { detectHumanChallenge, withBrowserContext } from './browser.js';

const MAX_SCREENSHOTS_KEPT = 30;

function pruneScreenshots() {
  try {
    if (!fs.existsSync(SCREENSHOTS_DIR)) return;
    const files = fs
      .readdirSync(SCREENSHOTS_DIR)
      .filter((f) => f.endsWith('.png'))
      .map((f) => {
        const full = path.join(SCREENSHOTS_DIR, f);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    for (const stale of files.slice(MAX_SCREENSHOTS_KEPT)) {
      fs.unlinkSync(stale.full);
    }
  } catch {
    // Non-fatal cleanup
  }
}

async function takeShot(page, jobId) {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  const shotPath = path.join(SCREENSHOTS_DIR, `job-${jobId}-${Date.now()}.png`);
  await page.screenshot({ path: shotPath, fullPage: false }).catch(() => {});
  pruneScreenshots();
  return fs.existsSync(shotPath) ? shotPath : null;
}

async function getBodyLower(page) {
  return page.evaluate(() => (document.body?.innerText || '').toLowerCase()).catch(() => '');
}

async function findFirstVisible(page, selectors) {
  for (const sel of selectors) {
    const group = page.locator(sel);
    const count = await group.count().catch(() => 0);
    for (let i = 0; i < count; i++) {
      const loc = group.nth(i);
      if (await loc.isVisible().catch(() => false)) return loc;
    }
  }
  return null;
}

async function hasScreeningQuestions(page) {
  return page
    .evaluate(() => {
      const ignored = /^(cargo|lugar|buscar|search|location|q|keyword)$/i;
      const visibleControls = Array.from(
        document.querySelectorAll('form textarea, form select, form input[type="radio"], form input[type="text"]'),
      ).filter((el) => {
        if (el.closest('header, nav, footer, [role="search"], .header, .navbar')) return false;
        const meta = `${el.getAttribute('name') || ''} ${el.getAttribute('id') || ''} ${el.getAttribute('placeholder') || ''}`;
        if (ignored.test((el.getAttribute('name') || '').trim())) return false;
        if (/cargo|lugar|buscar|search|location/i.test(meta)) return false;
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && el.offsetParent !== null;
      });
      const text = (document.body?.innerText || '').toLowerCase();
      const mentionsQuestions =
        text.includes('preguntas de selección') ||
        text.includes('preguntas del empleador') ||
        text.includes('cuestionario') ||
        text.includes('salario pretendido');
      return visibleControls.length > 0 && mentionsQuestions ? true : visibleControls.length >= 2;
    })
    .catch(() => false);
}

const PORTAL_FLOWS = {
  computrabajo: {
    label: 'Computrabajo',
    domain: 'computrabajo.com',
    loginCmd: 'npm run login -- computrabajo',
    alreadyPhrases: [
      'te aplicaste correctamente',
      'ya te postulaste',
      'ya estás postulado',
      'ya te aplicaste',
      'ya aplicaste',
      'postulación enviada',
      'aplicaste a esta oferta',
    ],
    applySelectors: [
      'a[data-href-offer-apply]',
      'a.b_primary:has-text("Aplicar")',
      'button:has-text("Aplicar")',
      'button:has-text("Postularme")',
      'a:has-text("Postularme")',
    ],
    confirmSelectors: [
      'button:has-text("Enviar postulación")',
      'button:has-text("Confirmar postulación")',
      'button:has-text("Enviar mi CV")',
    ],
    loginIndicators: ['/acceso', '/login', 'accede a tu cuenta', 'inicia sesión para postular'],
  },
  elempleo: {
    label: 'ElEmpleo',
    domain: 'elempleo.com',
    loginCmd: 'npm run login -- elempleo',
    alreadyPhrases: ['ya aplicaste', 'ya te postulaste', 'aplicación exitosa', 'postulación exitosa'],
    applySelectors: [
      'button.js-apply-offer-btn',
      'button.aplicar-oferta-detalle',
      'button:has-text("Postularme a oferta")',
      'button:has-text("Aplicar a oferta")',
      'button:has-text("Aplicar")',
    ],
    confirmSelectors: [],
    loginIndicators: ['/login', '/ingreso', 'inicia sesión', 'ingresa a tu cuenta'],
  },
  magneto: {
    label: 'Magneto365',
    domain: 'magneto365.com',
    loginCmd: 'npm run login -- magneto',
    alreadyPhrases: ['ya aplicaste', 'ya te postulaste', 'aplicación enviada', 'aplicación exitosa', 'postulación exitosa'],
    applySelectors: [
      'button[class*="magneto-apply"]',
      'button[class*="applyButton_apply-btn"]',
      'button:has-text("Aplicar")',
      'button:has-text("Postularme")',
    ],
    confirmSelectors: [],
    loginIndicators: ['iniciar-sesion', 'sign-in', '/login', 'inicia sesión para aplicar'],
  },
  mitrabajo: {
    label: 'MiTrabajo.co',
    domain: 'mitrabajo.co',
    loginCmd: 'npm run login -- mitrabajo',
    alreadyPhrases: ['ya aplicaste', 'ya te postulaste', 'postulación exitosa', 'aplicación enviada'],
    applySelectors: [
      'button:has-text("Postularme")',
      'button:has-text("Aplicar")',
      'a:has-text("Postularme")',
    ],
    confirmSelectors: [],
    loginIndicators: ['/signin', '/login', 'iniciar sesión', 'ingresa tu contraseña'],
  },
  getonbrd: {
    label: 'Get on Board',
    domain: 'getonbrd.com',
    loginCmd: 'npm run login -- getonbrd',
    alreadyPhrases: ['ya postulaste', 'already applied', 'postulación enviada', 'application sent'],
    applySelectors: [
      'a:has-text("Postular")',
      'button:has-text("Postular")',
      'a:has-text("Apply")',
      'button:has-text("Apply")',
      '[data-test="apply-button"]',
    ],
    confirmSelectors: [
      'button[type="submit"]:has-text("Postular")',
      'button[type="submit"]:has-text("Enviar")',
      'button[type="submit"]:has-text("Apply")',
    ],
    loginIndicators: ['/login', '/sign_in', 'inicia sesión', 'sign in'],
  },
};

function matchesAny(text, list) {
  return list.some((needle) => text.includes(needle));
}

/**
 * Parameterized two-step human-in-the-loop applier.
 * Never fabricates answers to screening questions or bypasses CAPTCHAs.
 */
export async function applyToJob(job) {
  const flow = PORTAL_FLOWS[job.portal];
  if (!flow) {
    return {
      status: 'manual_required',
      message: `${job.portal} requiere postulación directa desde el enlace.`,
      screenshotPath: null,
    };
  }

  return withBrowserContext(async (context) => {
    const page = context.pages()[0] || (await context.newPage());
    try {
      await page.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});

      const initialChallenge = await detectHumanChallenge(page);
      if (initialChallenge.blocked) {
        return {
          status: 'manual_required',
          message: `${initialChallenge.reason}. Ábrela manualmente desde el enlace.`,
          screenshotPath: await takeShot(page, job.id),
        };
      }

      const initialBody = await getBodyLower(page);
      if (matchesAny(initialBody, flow.alreadyPhrases)) {
        return {
          status: 'already_applied',
          message: `Ya figurabas postulado en ${flow.label}.`,
          screenshotPath: await takeShot(page, job.id),
        };
      }

      const applyBtn = await findFirstVisible(page, flow.applySelectors);
      if (!applyBtn) {
        return {
          status: 'manual_required',
          message: `No se encontró botón de postulación directa en ${flow.label}.`,
          screenshotPath: await takeShot(page, job.id),
        };
      }

      await applyBtn.click({ timeout: 10000 });
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(1200);

      const postChallenge = await detectHumanChallenge(page);
      if (postChallenge.blocked) {
        return {
          status: 'manual_required',
          message: `${postChallenge.reason}. Complétala manualmente.`,
          screenshotPath: await takeShot(page, job.id),
        };
      }

      const currentUrl = page.url().toLowerCase();
      const midBody = await getBodyLower(page);

      if (matchesAny(currentUrl, flow.loginIndicators) || matchesAny(midBody, flow.loginIndicators)) {
        return {
          status: 'manual_required',
          message: `Sesión no iniciada en ${flow.label}. Ejecuta "${flow.loginCmd}" en tu PC.`,
          screenshotPath: await takeShot(page, job.id),
        };
      }

      if (!currentUrl.includes(flow.domain)) {
        return {
          status: 'manual_required',
          message: `La vacante de ${flow.label} redirigió a un portal externo de la empresa.`,
          screenshotPath: await takeShot(page, job.id),
        };
      }

      if (matchesAny(midBody, flow.alreadyPhrases)) {
        return {
          status: 'applied',
          message: `Postulación enviada en ${flow.label}.`,
          screenshotPath: await takeShot(page, job.id),
        };
      }

      if (await hasScreeningQuestions(page)) {
        return {
          status: 'manual_required',
          message: `${flow.label} solicita preguntas filtro del empleador. Complétala manualmente.`,
          screenshotPath: await takeShot(page, job.id),
        };
      }

      if (flow.confirmSelectors.length > 0) {
        const confirmBtn = await findFirstVisible(page, flow.confirmSelectors);
        if (confirmBtn) {
          await confirmBtn.click({ timeout: 10000 }).catch(() => {});
          await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
          await page.waitForTimeout(1200);
          const finalBody = await getBodyLower(page);
          if (matchesAny(finalBody, flow.alreadyPhrases)) {
            return {
              status: 'applied',
              message: `Postulación enviada en ${flow.label}.`,
              screenshotPath: await takeShot(page, job.id),
            };
          }
        }
      }

      return {
        status: 'manual_required',
        message: `${flow.label} requiere confirmación o pasos adicionales desde el enlace.`,
        screenshotPath: await takeShot(page, job.id),
      };
    } catch (err) {
      return {
        status: 'error',
        message: `Error intentando postular: ${err.message}`,
        screenshotPath: await takeShot(page, job.id),
      };
    }
  });
}
