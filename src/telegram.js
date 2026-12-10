import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { parseExperienceYears } from './details.js';

function apiBase() {
  if (!config.telegramBotToken) {
    throw new Error('TELEGRAM_BOT_TOKEN no está configurado');
  }
  return `https://api.telegram.org/bot${config.telegramBotToken}`;
}

export function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function callTelegram(method, payload, timeoutMs = 25000) {
  const res = await fetch(`${apiBase()}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Telegram ${method} falló: ${data.description || res.status}`);
  }
  return data.result;
}

export async function getUpdates(offset, timeoutSeconds = 25) {
  const payload = {
    timeout: timeoutSeconds,
    allowed_updates: ['message', 'callback_query'],
  };
  if (offset !== null && offset !== undefined) {
    payload.offset = Number(offset);
  }
  return callTelegram('getUpdates', payload, (timeoutSeconds + 10) * 1000);
}

export async function sendMessage(chatId, htmlText, extra = {}) {
  return callTelegram('sendMessage', {
    chat_id: chatId,
    text: htmlText,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...extra,
  });
}

export async function editMessageText(chatId, messageId, htmlText, extra = {}) {
  return callTelegram('editMessageText', {
    chat_id: chatId,
    message_id: Number(messageId),
    text: htmlText,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...extra,
  });
}

export async function answerCallbackQuery(callbackQueryId, text = '', showAlert = false) {
  return callTelegram('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text,
    show_alert: showAlert,
  });
}

export async function sendPhoto(chatId, photoPath, caption = '') {
  const buffer = fs.readFileSync(photoPath);
  const blob = new Blob([buffer], { type: 'image/png' });
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', blob, path.basename(photoPath));
  if (caption) {
    form.append('caption', caption.slice(0, 1000));
  }

  const res = await fetch(`${apiBase()}/sendPhoto`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json();
  if (!data.ok) {
    throw new Error(`Telegram sendPhoto falló: ${data.description || res.status}`);
  }
  return data.result;
}

const PORTAL_LABELS = {
  linkedin: 'LinkedIn',
  getonbrd: 'Get on Board',
  computrabajo: 'Computrabajo',
  elempleo: 'ElEmpleo',
  magneto: 'Magneto365',
  mitrabajo: 'MiTrabajo.co',
  talent: 'Talent.com',
  remotive: 'Remotive',
  jobicy: 'Jobicy',
  himalayas: 'Himalayas',
  remoteok: 'RemoteOK',
  weworkremotely: 'WeWorkRemotely',
  externo: 'Portal externo',
};

export function getPortalLabel(portal) {
  return PORTAL_LABELS[portal] || portal;
}

export function formatJobCard(job, statusBanner = null) {
  const portalLabel = getPortalLabel(job.portal);
  const emoji = job.trackEmoji || '💼';
  const lines = [];

  if (statusBanner) {
    lines.push(statusBanner);
    lines.push('');
  }

  lines.push(`${emoji} <b>${escapeHtml(job.title)}</b>`);
  if (job.trackLabel) {
    lines.push(`🏷️ Carril: <b>${escapeHtml(job.trackLabel)}</b>${job.cvHint ? ` · 📄 <i>${escapeHtml(job.cvHint)}</i>` : ''}`);
  }
  lines.push(`🏢 ${escapeHtml(job.company || 'Empresa confidencial')}`);
  lines.push(`📍 ${escapeHtml(job.location || 'Sin ubicación')} · ${escapeHtml(job.modality || 'Por definir')}`);

  if (job.salary) {
    lines.push(`💰 ${escapeHtml(job.salary)}`);
  }

  if (job.publishedText) {
    const freshBadge = job.ageHours !== null && job.ageHours !== undefined && Number(job.ageHours) < 24
      ? ' · 🆕 <b>&lt; 24h</b>'
      : '';
    lines.push(`🕒 ${escapeHtml(job.publishedText)}${freshBadge}`);
  }

  if (job.applicantsCount !== null && job.applicantsCount !== undefined) {
    const icon = Number(job.applicantsCount) <= config.maxApplicants ? '✅' : '⚠️';
    lines.push(`👥 ${icon} <b>${Number(job.applicantsCount)}</b> postulantes`);
  }

  if (job.experience) {
    const expYears = parseExperienceYears(job.experience);
    const expBadge = expYears !== null && expYears <= config.preferMaxExpYears ? ' ✅' : '';
    lines.push(`🎓 Experiencia: <b>${escapeHtml(job.experience)}</b>${expBadge}`);
  }

  if (job.languageNote) {
    lines.push(`🌐 ⚠️ <i>${escapeHtml(job.languageNote)}</i>`);
  }

  if (job.summary) {
    lines.push(`📝 ${escapeHtml(job.summary)}`);
  }

  if (job.aiNote) {
    lines.push(`✨ <b>IA:</b> <i>${escapeHtml(job.aiNote)}</i>`);
  }

  const kw = Array.isArray(job.matchedKeywords) ? job.matchedKeywords.slice(0, 6).join(', ') : '';
  lines.push(
    `🔎 ${escapeHtml(portalLabel)} · Puntaje: <b>${Number(job.score || 0)}</b>${kw ? ` (${escapeHtml(kw)})` : ''}`,
  );
  if (job.id) {
    lines.push(`🆔 #${job.id}`);
  }

  return lines.join('\n');
}

export function buildJobKeyboard(job, { interactive = false } = {}) {
  if (!interactive) {
    return {
      inline_keyboard: [[{ text: '🔗 Abrir y postular', url: job.url }]],
    };
  }
  return {
    inline_keyboard: [
      [
        { text: '✅ Postular', callback_data: `apply:${job.id}` },
        { text: '❌ Descartar', callback_data: `discard:${job.id}` },
      ],
      [
        { text: '✋ Ya postulé', callback_data: `applied:${job.id}` },
        { text: '🔗 Ver oferta', url: job.url },
      ],
    ],
  };
}

export function formatApplicationsReport(apps) {
  const active = apps.filter((a) => a.isActive);
  const archived = apps.filter((a) => !a.isActive);
  const lines = [
    `📋 <b>Seguimiento de postulaciones</b> (${active.length} activas · ${archived.length} cerradas)`,
    '',
  ];

  if (active.length === 0) {
    lines.push('No tienes postulaciones activas registradas aún.');
  } else {
    lines.push('<b>🟢 Activas:</b>');
    for (const app of active.slice(0, 20)) {
      const titleHtml = app.url
        ? `<a href="${escapeHtml(app.url)}">${escapeHtml(app.title)}</a>`
        : escapeHtml(app.title);
      lines.push(`• <code>#${app.id}</code> <b>${titleHtml}</b> — ${escapeHtml(app.company)}`);
      lines.push(`  ${escapeHtml(getPortalLabel(app.portal))} · Estado: <b>${escapeHtml(app.portalStatus)}</b>`);
    }
  }

  if (archived.length > 0) {
    lines.push('');
    lines.push(`<b>📁 Cerradas (${archived.length}):</b>`);
    for (const app of archived.slice(0, 5)) {
      lines.push(`• <code>#${app.id}</code> ${escapeHtml(app.title)} (${escapeHtml(app.company)}) — ${escapeHtml(app.portalStatus)}`);
    }
  }

  lines.push('');
  lines.push('💡 Registrar externa: <code>/aplicada Cargo | Empresa | Portal o URL</code>');
  lines.push('✏️ Cambiar estado: <code>/proceso ID Nuevo estado</code>');
  return lines.join('\n');
}
