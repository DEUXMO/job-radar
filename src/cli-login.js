import { saveSessionCookies, withBrowserContext } from './browser.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PORTAL_LOGINS = {
  computrabajo: {
    label: 'Computrabajo',
    url: 'https://candidato.co.computrabajo.com/acceso/',
  },
  elempleo: {
    label: 'ElEmpleo',
    url: 'https://www.elempleo.com/co/iniciar-sesion',
  },
  magneto: {
    label: 'Magneto365',
    url: 'https://www.magneto365.com/co/iniciar-sesion',
  },
  mitrabajo: {
    label: 'MiTrabajo.co',
    url: 'https://mitrabajo.co/signin',
  },
  getonbrd: {
    label: 'Get on Board',
    url: 'https://www.getonbrd.com/webpros/login',
  },
};

const portalKey = String(process.argv[2] || '').trim().toLowerCase();
const target = PORTAL_LOGINS[portalKey];

if (!target) {
  console.log('Uso: npm run login -- <portal>');
  console.log(`Portales disponibles: ${Object.keys(PORTAL_LOGINS).join(' | ')}`);
  process.exit(1);
}

console.log('====================================================');
console.log(`🔐 Abriendo ${target.label} en el perfil aislado del bot...`);
console.log('1. Inicia sesión normalmente y sube tu CV en el portal.');
console.log('2. Cuando termines, cierra la ventana del navegador.');
console.log('   Las cookies de sesión se guardan automáticamente cada 3s.');
console.log('====================================================');

await withBrowserContext(
  async (context) => {
    const page = context.pages()[0] || (await context.newPage());
    let closed = false;
    context.on('close', () => {
      closed = true;
    });

    await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: 30000 });

    while (!closed) {
      try {
        await saveSessionCookies(context);
      } catch {
        break;
      }
      await sleep(3000);
    }
  },
  { headless: false },
);

console.log(`✅ Sesión de ${target.label} guardada en data/session-cookies.json.`);
