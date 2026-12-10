import { annotateJobsWithAI } from './ai-reviewer.js';
import { applyToJob } from './applier.js';
import { closeActiveBrowser } from './browser.js';
import { config, profile } from './config.js';
import { pickDiverseTopJobs, runSearch } from './scrapers/index.js';
import { defaultStore } from './store.js';
import {
  answerCallbackQuery,
  buildJobKeyboard,
  editMessageText,
  escapeHtml,
  formatApplicationsReport,
  formatJobCard,
  getUpdates,
  sendMessage,
  sendPhoto,
} from './telegram.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!config.telegramBotToken) {
  console.error('❌ Falta TELEGRAM_BOT_TOKEN en .env.');
  process.exit(1);
}

let isSearching = false;
let isShuttingDown = false;
const activeApplies = new Set();

function isAuthorizedChat(chatId) {
  if (!config.telegramChatId) return false;
  return String(chatId) === String(config.telegramChatId);
}

async function notifyNewJobs(chatId, jobs) {
  const toSend = pickDiverseTopJobs(jobs, config.maxNotificationsPerRun);
  if (toSend.length > 0 && config.geminiApiKey) {
    await annotateJobsWithAI(toSend, 8);
  }

  let sent = 0;
  for (const job of toSend) {
    try {
      const msg = await sendMessage(chatId, formatJobCard(job), {
        reply_markup: buildJobKeyboard(job, { interactive: true }),
      });
      defaultStore.updateJobStatus(job.id, 'notified', {
        telegramMessageId: msg.message_id,
        aiNote: job.aiNote,
      });
      sent++;
      await sleep(350);
    } catch (err) {
      console.error(`Error enviando oferta #${job.id}:`, err.message);
    }
  }
  return sent;
}

async function executeSearch(reason = 'programada', targetChatId = config.telegramChatId) {
  if (isSearching) {
    if (targetChatId && reason === 'manual') {
      await sendMessage(targetChatId, '⏳ Ya hay una búsqueda en curso. Espera un momento.');
    }
    return;
  }

  isSearching = true;
  try {
    console.log(`[${new Date().toISOString()}] Iniciando búsqueda (${reason})...`);
    const result = await runSearch({ dryRun: false, store: defaultStore });
    const notified =
      targetChatId && result.newJobs.length > 0
        ? await notifyNewJobs(targetChatId, result.newJobs)
        : 0;

    defaultStore.recordRun({
      startedAt: result.startedAt,
      finishedAt: new Date().toISOString(),
      totalScanned: result.totalScanned,
      newSaved: result.newJobs.length,
      notified,
      warnings: result.warnings,
    });

    if (targetChatId && (result.newJobs.length > 0 || reason === 'manual')) {
      const lines = [
        `📊 <b>Resumen de búsqueda (${escapeHtml(reason)})</b>`,
        `• Escaneadas: <b>${result.totalScanned}</b>`,
        `• Nuevas guardadas: <b>${result.newJobs.length}</b>`,
        `• Enviadas: <b>${notified}</b>`,
      ];
      if (result.warnings.length > 0) {
        lines.push(`⚠️ Avisos:\n${result.warnings.slice(0, 5).map((w) => `- ${escapeHtml(w)}`).join('\n')}`);
      }
      await sendMessage(targetChatId, lines.join('\n')).catch(() => {});
    }
  } catch (err) {
    console.error('Error en executeSearch:', err.message);
    if (targetChatId && reason === 'manual') {
      await sendMessage(targetChatId, `❌ Error ejecutando la búsqueda: ${escapeHtml(err.message)}`).catch(
        () => {},
      );
    }
  } finally {
    isSearching = false;
  }
}

async function handleCommand(message) {
  const chatId = String(message.chat?.id || '');
  const text = String(message.text || '').trim();
  const cmd = text.split(/\s+/)[0].toLowerCase().split('@')[0];

  if (!config.telegramChatId) {
    await sendMessage(
      chatId,
      `👋 Tu <b>TELEGRAM_CHAT_ID</b> es: <code>${escapeHtml(chatId)}</code>\n` +
        'Pégalo en <code>.env</code> (o en GitHub Secrets) y reinicia el bot.',
    );
    return;
  }

  if (!isAuthorizedChat(chatId)) return;

  if (cmd === '/id') {
    await sendMessage(chatId, `🆔 Tu Chat ID autorizado: <code>${escapeHtml(chatId)}</code>`);
    return;
  }

  if (cmd === '/start' || cmd === '/ayuda' || cmd === '/help') {
    await sendMessage(
      chatId,
      [
        '🤖 <b>Job Radar Personal — Comandos</b>',
        '• /buscar — Escanea los 8 portales ahora',
        '• /pendientes — Muestra vacantes pendientes de decidir',
        '• /postulaciones — Lista tus postulaciones activas y cerradas',
        '• /aplicada <i>Cargo | Empresa | Portal o URL</i> — Registra una postulación manual',
        '• /proceso <i>ID Nuevo estado</i> — Actualiza el estado de una postulación',
        '• /perfil — Muestra tus carriles y filtros activos',
        '• /estado — Estadísticas y última corrida',
      ].join('\n'),
    );
    return;
  }

  if (cmd === '/perfil') {
    const tracks = (profile.tracks || []).map((t) => `  ${t.emoji} <b>${escapeHtml(t.label)}</b> → <i>${escapeHtml(t.cvHint)}</i>`);
    await sendMessage(
      chatId,
      [
        '🎯 <b>Perfil activo</b>',
        ...tracks,
        '',
        `• Experiencia ideal: ≤ <b>${config.preferMaxExpYears} años</b> (máx. aceptable: ${config.maxAcceptableExpYears})`,
        `• Antigüedad máx.: <b>${config.maxAgeDays} días</b> (prioridad &lt; ${config.preferUnderHours}h)`,
        `• Puntaje mínimo: <b>${config.minMatchScore}</b>`,
        `• Gemini IA: <b>${config.geminiApiKey ? 'Activada' : 'Opcional (sin API key)'}</b>`,
      ].join('\n'),
    );
    return;
  }

  if (cmd === '/estado') {
    const stats = defaultStore.getStats();
    const appStats = defaultStore.countApplications();
    const statusLines = Object.entries(stats.byStatus).map(([k, v]) => `  - ${escapeHtml(k)}: <b>${v}</b>`);
    const trackLines = Object.entries(stats.byTrack).map(([k, v]) => `  - ${escapeHtml(k)}: <b>${v}</b>`);
    await sendMessage(
      chatId,
      [
        '📈 <b>Estado de Job Radar</b>',
        `• Postulaciones: <b>${appStats.active}</b> activas (${appStats.total} totales)`,
        `• Ofertas registradas: <b>${stats.total}</b>`,
        ...(statusLines.length ? statusLines : ['  - Sin registros']),
        ...(trackLines.length ? ['', '🏷️ <b>Por carril:</b>', ...trackLines] : []),
        stats.lastRun
          ? `\n• Última corrida: <code>${escapeHtml(stats.lastRun.finishedAt)}</code> (${stats.lastRun.totalScanned} escaneadas, ${stats.lastRun.newSaved} nuevas)`
          : '\n• Última corrida: aún no ejecutada',
      ].join('\n'),
    );
    return;
  }

  if (cmd === '/postulaciones' || cmd === '/procesos') {
    const apps = defaultStore.listApplications({ limit: 40 });
    await sendMessage(chatId, formatApplicationsReport(apps));
    return;
  }

  if (cmd === '/aplicada') {
    const parts = text
      .slice(cmd.length)
      .trim()
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 2) {
      await sendMessage(
        chatId,
        '📝 Uso: <code>/aplicada Cargo | Empresa | Portal o URL</code>',
      );
      return;
    }
    const [title, company, portalOrUrl = 'externo'] = parts;
    const isUrl = /^https?:\/\//i.test(portalOrUrl);
    const res = defaultStore.upsertApplication({
      portal: isUrl ? 'externo' : portalOrUrl.toLowerCase().slice(0, 32),
      externalId: `manual-${Date.now()}`,
      title,
      company,
      url: isUrl ? portalOrUrl : '',
      source: 'manual_cmd',
      portalStatus: 'Enviada',
      appliedText: 'Hoy',
      isActive: true,
    });
    await sendMessage(
      chatId,
      `✅ Registrada como <code>#${res.record?.id}</code>: <b>${escapeHtml(title)}</b> en <b>${escapeHtml(company)}</b>.`,
    );
    return;
  }

  if (cmd === '/proceso') {
    const match = text.slice(cmd.length).trim().match(/^#?(\d+)\s+(.+)$/);
    if (!match) {
      await sendMessage(chatId, '✏️ Uso: <code>/proceso ID Nuevo estado</code>');
      return;
    }
    const updated = defaultStore.updateApplicationStatus(Number.parseInt(match[1], 10), match[2]);
    if (!updated) {
      await sendMessage(chatId, `❌ No encontré la postulación <code>#${escapeHtml(match[1])}</code>.`);
      return;
    }
    await sendMessage(
      chatId,
      `🔄 <code>#${updated.id}</code> (<b>${escapeHtml(updated.title)}</b>) → <b>${escapeHtml(updated.portalStatus)}</b>`,
    );
    return;
  }

  if (cmd === '/pendientes') {
    const pending = defaultStore.getPendingJobs(10);
    if (pending.length === 0) {
      await sendMessage(chatId, '✅ No tienes ofertas pendientes. Usa /buscar para escanear.');
      return;
    }
    for (const job of pending) {
      const msg = await sendMessage(chatId, formatJobCard(job), {
        reply_markup: buildJobKeyboard(job, { interactive: true }),
      });
      defaultStore.updateJobStatus(job.id, 'notified', { telegramMessageId: msg.message_id });
      await sleep(300);
    }
    return;
  }

  if (cmd === '/buscar') {
    await sendMessage(chatId, '🔎 Buscando ofertas en los 8 portales (en segundo plano)...');
    // Fire-and-forget so Telegram polling stays responsive while scanning
    executeSearch('manual', chatId).catch((err) => console.error('Error en /buscar:', err.message));
  }
}

async function processApply(chatId, messageId, job) {
  try {
    const outcome = await applyToJob(job);
    const isApplied = outcome.status === 'applied' || outcome.status === 'already_applied';

    defaultStore.updateJobStatus(job.id, outcome.status, { note: outcome.message });
    if (isApplied) {
      defaultStore.upsertApplication({
        portal: job.portal,
        externalId: job.external_id,
        title: job.title,
        company: job.company,
        location: job.location,
        url: job.url,
        source: 'bot',
        portalStatus: outcome.status === 'already_applied' ? 'Ya postulado' : 'Postulado',
        appliedText: 'Hoy',
        isActive: true,
        jobId: job.id,
      });
    }

    const banner =
      outcome.status === 'applied'
        ? `✅ <b>POSTULADO</b>\n<i>${escapeHtml(outcome.message)}</i>`
        : outcome.status === 'already_applied'
          ? `✅ <b>YA ESTABAS POSTULADO</b>\n<i>${escapeHtml(outcome.message)}</i>`
          : outcome.status === 'manual_required'
            ? `⚠️ <b>REQUIERE ACCIÓN MANUAL</b>\n<i>${escapeHtml(outcome.message)}</i>`
            : `❌ <b>ERROR AL POSTULAR</b>\n<i>${escapeHtml(outcome.message)}</i>`;

    if (messageId) {
      await editMessageText(chatId, messageId, formatJobCard(job, banner), {
        reply_markup: buildJobKeyboard(job, { interactive: !isApplied }),
      }).catch(() => {});
    }

    if (outcome.screenshotPath) {
      await sendPhoto(
        chatId,
        outcome.screenshotPath,
        `Oferta #${job.id} (${job.title}) — ${outcome.message}`,
      ).catch(() => {});
    }
  } finally {
    activeApplies.delete(job.id);
  }
}

async function handleCallback(callbackQuery) {
  const chatId = String(callbackQuery.message?.chat?.id || '');
  const messageId = callbackQuery.message?.message_id;
  const data = String(callbackQuery.data || '');

  if (!isAuthorizedChat(chatId)) {
    await answerCallbackQuery(callbackQuery.id, 'No autorizado.', true).catch(() => {});
    return;
  }

  const [action, rawId] = data.split(':');
  const jobId = Number.parseInt(rawId, 10);
  const job = Number.isFinite(jobId) ? defaultStore.getJobById(jobId) : null;

  if (!job) {
    await answerCallbackQuery(callbackQuery.id, 'Oferta no encontrada.', true).catch(() => {});
    return;
  }

  if (action === 'discard') {
    defaultStore.updateJobStatus(job.id, 'discarded', { note: 'Descartada desde Telegram' });
    await answerCallbackQuery(callbackQuery.id, 'Oferta descartada.').catch(() => {});
    if (messageId) {
      await editMessageText(chatId, messageId, formatJobCard(job, '❌ <b>DESCARTADA</b>'), {
        reply_markup: buildJobKeyboard(job, { interactive: false }),
      }).catch(() => {});
    }
    return;
  }

  if (action === 'applied') {
    defaultStore.updateJobStatus(job.id, 'applied', { note: 'Postulada manualmente' });
    defaultStore.upsertApplication({
      portal: job.portal,
      externalId: job.external_id,
      title: job.title,
      company: job.company,
      location: job.location,
      url: job.url,
      source: 'manual_btn',
      portalStatus: 'Postulado (manual)',
      appliedText: 'Hoy',
      isActive: true,
      jobId: job.id,
    });
    await answerCallbackQuery(callbackQuery.id, '¡Registrada en /postulaciones!').catch(() => {});
    if (messageId) {
      await editMessageText(chatId, messageId, formatJobCard(job, '✅ <b>POSTULADO MANUALMENTE</b>'), {
        reply_markup: buildJobKeyboard(job, { interactive: false }),
      }).catch(() => {});
    }
    return;
  }

  if (action === 'apply') {
    if (job.status === 'applied' || job.status === 'already_applied') {
      await answerCallbackQuery(callbackQuery.id, 'Ya figurabas postulado.').catch(() => {});
      return;
    }
    if (activeApplies.has(job.id)) {
      await answerCallbackQuery(callbackQuery.id, 'Ya se está procesando...').catch(() => {});
      return;
    }

    activeApplies.add(job.id);
    defaultStore.updateJobStatus(job.id, 'approved');
    await answerCallbackQuery(callbackQuery.id, 'Iniciando postulación...').catch(() => {});
    if (messageId) {
      await editMessageText(chatId, messageId, formatJobCard(job, '⏳ <b>POSTULANDO...</b>'), {
        reply_markup: buildJobKeyboard(job, { interactive: false }),
      }).catch(() => {});
    }

    // Non-blocking background apply so Telegram polling continues accepting commands
    processApply(chatId, messageId, job).catch((err) =>
      console.error(`Error procesando postulación #${job.id}:`, err.message),
    );
  }
}

async function checkScheduledSearch() {
  if (!config.telegramChatId || isSearching || isShuttingDown) return;
  const intervalMs = config.searchIntervalHours * 3600 * 1000;
  const lastRunAt = defaultStore.getLastRunAt();
  if (lastRunAt === null || Date.now() - lastRunAt >= intervalMs) {
    await executeSearch('automática', config.telegramChatId);
  }
}

async function pollLoop() {
  const savedOffset = defaultStore.getKv('telegram_update_offset');
  let parsedOffset = savedOffset !== null ? Number.parseInt(savedOffset, 10) : null;
  let backoffMs = 3000;

  console.log('🤖 Job Radar Bot (modo local interactivo) iniciado.');

  const initialTimer = setTimeout(() => {
    checkScheduledSearch().catch((err) => console.error('Error scheduler:', err.message));
  }, 5000);

  const intervalTimer = setInterval(() => {
    checkScheduledSearch().catch((err) => console.error('Error scheduler:', err.message));
  }, 120000);

  while (!isShuttingDown) {
    try {
      const updates = await getUpdates(parsedOffset, 25);
      backoffMs = 3000;
      for (const update of updates) {
        parsedOffset = update.update_id + 1;
        defaultStore.setKv('telegram_update_offset', String(parsedOffset));
        if (update.message?.text) {
          await handleCommand(update.message);
        } else if (update.callback_query) {
          await handleCallback(update.callback_query);
        }
      }
    } catch (err) {
      if (isShuttingDown) break;
      console.error(`Error polling Telegram (reintentando en ${backoffMs / 1000}s):`, err.message);
      await sleep(backoffMs);
      backoffMs = Math.min(backoffMs * 2, 60000);
    }
  }

  clearTimeout(initialTimer);
  clearInterval(intervalTimer);
}

async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n🛑 Recibido ${signal}, cerrando navegador y guardando estado...`);
  await closeActiveBrowser();
  process.exit(0);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

pollLoop();
