# Job Radar Personal

Buscador y clasificador automático de vacantes **multi-carril** con alertas por **Telegram**, ejecución **100% gratis en GitHub Actions** cada 4 horas, análisis opcional con **Gemini IA**, y **modo local opcional** con botones interactivos, tracker de postulaciones y auto-postulación controlada (*human-in-the-loop*) con Playwright.

---

## ¿Qué hace diferente a este proyecto?

- **100% configurable en [`profile.json`](./profile.json)** (sin datos personales ni rutas hardcodeadas en el código).
- **Clasificación por 4 carriles** (con recomendación de qué versión de CV enviar en cada oferta):
  - 🎯 **Analista Funcional / Requerimientos / Business Analyst TI**
  - 🧪 **Analista QA / Control de Calidad Funcional (E2E · UAT · SQL)**
  - 💻 **Desarrollador Software / Backend (PHP · Laravel · Livewire · PostgreSQL · Python · Java)**
  - 🛡️ **Analista de Ciberseguridad Junior / SOC Jr**
- **12 portales en paralelo sin navegador** con **balanceo round-robin** para que ningún portal monopolice tus alertas:
  - **Colombia / LATAM:** LinkedIn (Jobs Guest API), Get on Board (API), Computrabajo, ElEmpleo, Magneto365, MiTrabajo.co (API), Talent.com.
  - **Remoto internacional (LATAM / Worldwide):** RemoteOK (API), WeWorkRemotely (RSS), Remotive (API), Jobicy (API), Himalayas (API).
- **Filtros inteligentes**: descarta ruido no-TI (calidad de alimentos/planta/HSEQ, seguridad física, ventas), descarta roles Senior/Lead/Architect, valida elegibilidad geográfica (Colombia + LATAM + Worldwide) y avisa cuando una oferta exige inglés C1/fluido.
- **IA opcional gratis (Gemini)**: si agregas `GEMINI_API_KEY`, añade una nota breve de encaje en cada tarjeta de Telegram.

---

## Opción A (Recomendada): Correr 24/7 GRATIS en GitHub Actions

No necesitas tener tu PC encendida ni pagar servidor:

1. Sube este proyecto a un **repositorio privado** en tu cuenta de GitHub.
2. Crea tu bot en Telegram hablando con **`@BotFather`** (`/newbot`) y guarda el **token**.
3. Obtén tu **`TELEGRAM_CHAT_ID`** (envíale un mensaje a tu bot y consulta `https://api.telegram.org/bot<TU_TOKEN>/getUpdates`, o corre `npm run bot` una vez localmente y envíale `/start`).
4. En tu repositorio de GitHub ve a **Settings → Secrets and variables → Actions → New repository secret** y agrega:
   - `TELEGRAM_BOT_TOKEN` *(obligatorio)*
   - `TELEGRAM_CHAT_ID` *(obligatorio)*
   - `GEMINI_API_KEY` *(opcional — gratis en [Google AI Studio](https://aistudio.google.com/apikey))*
5. Ve a la pestaña **Actions → Job Radar → Run workflow** para probarlo al instante (puedes marcar `dry_run` la primera vez).

El workflow [`.github/workflows/job-radar.yml`](./.github/workflows/job-radar.yml) correrá automáticamente **cada 4 horas** y guardará `state/db.json` en el repositorio para no repetir vacantes ya enviadas.

---

## Opción B (Opcional): Modo local interactivo en tu PC

Si además quieres usar botones (`✅ Postular`, `❌ Descartar`, `✋ Ya postulé`), seguimiento (`/postulaciones`, `/aplicada`, `/proceso`) y auto-postulación asistida con Playwright:

```bash
npm install
cp .env.example .env
# Edita .env con tu TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID y BROWSER_PATH

# Prueba de lógica y filtros
npm test

# Escaneo de prueba en consola (sin enviar a Telegram)
npm run scan:dry

# Guardar sesión en los portales que quieras auto-postular
npm run login -- computrabajo
npm run login -- elempleo
npm run login -- magneto
npm run login -- mitrabajo
npm run login -- getonbrd

# Iniciar bot interactivo
npm run bot
```

> **Seguridad y ética:** el bot nunca intenta evadir CAPTCHAs/Cloudflare ni responder cuestionarios filtro por ti; si detecta alguno, toma captura y te envía el enlace directo en Telegram.

---

## Comandos de Telegram (en modo local `npm run bot`)

- `/buscar` — Ejecuta un escaneo inmediato en segundo plano sin bloquear el bot.
- `/pendientes` — Muestra vacantes guardadas pendientes de decidir.
- `/postulaciones` — Tablero de postulaciones activas y cerradas.
- `/aplicada Cargo | Empresa | Portal o URL` — Registra una postulación hecha fuera del bot (LinkedIn, etc.).
- `/proceso ID Nuevo estado` — Actualiza el estado (ej. `/proceso 3 Entrevista técnica`).
- `/perfil` · `/estado` · `/ayuda` — Carriles activos, estadísticas y ayuda.
