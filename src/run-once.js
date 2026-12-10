import { annotateJobsWithAI } from './ai-reviewer.js';
import { config } from './config.js';
import { pickDiverseTopJobs, runSearch } from './scrapers/index.js';
import { defaultStore } from './store.js';
import { buildJobKeyboard, escapeHtml, formatJobCard, sendMessage } from './telegram.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dryRun = process.argv.includes('--dry-run');
const isCi = Boolean(process.env.GITHUB_ACTIONS);

async function main() {
  console.log(
    dryRun
      ? '🔎 Job Radar — ejecutando escaneo de prueba (--dry-run)...'
      : '🔎 Job Radar — ejecutando escaneo...',
  );

  const result = await runSearch({ dryRun, store: defaultStore });

  console.log('\n📊 Resumen por portal:');
  for (const [portal, count] of Object.entries(result.byPortal)) {
    console.log(`  - ${portal}: ${count} ofertas brutas`);
  }
  console.log(`Total deduplicadas: ${result.totalScanned}`);
  console.log(`Coincidencias aceptadas (score >= ${config.minMatchScore}): ${result.acceptedCount}`);
  if (!dryRun) {
    console.log(`Nuevas guardadas en state/db.json: ${result.newJobs.length}`);
  }

  if (Object.keys(result.rejectedReasons).length > 0) {
    console.log('\nDescartadas por filtro:');
    for (const [reason, count] of Object.entries(result.rejectedReasons)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)) {
      console.log(`  - ${reason}: ${count}`);
    }
  }

  if (result.warnings.length > 0) {
    console.log('\n⚠️ Avisos:');
    for (const w of result.warnings) {
      console.log(`  - ${w}`);
    }
  }

  // Include both newly discovered jobs and any previously queued status='new' jobs
  // so multi-portal vacancies are never left stranded in the queue.
  const unnotifiedPool = dryRun
    ? result.acceptedMatches
    : defaultStore
        .load()
        .jobs.filter((j) => j.status === 'new')
        .sort((a, b) => b.score - a.score || b.id - a.id);

  const toNotify = pickDiverseTopJobs(unnotifiedPool, config.maxNotificationsPerRun);

  if (toNotify.length > 0 && config.geminiApiKey) {
    console.log(`\n✨ Enriqueciendo Top ${Math.min(8, toNotify.length)} con Gemini...`);
    await annotateJobsWithAI(toNotify, 8);
    if (!dryRun) {
      for (const job of toNotify) {
        if (job.aiNote && job.id) {
          defaultStore.updateJobStatus(job.id, job.status, { aiNote: job.aiNote });
        }
      }
    }
  }

  console.log(`\n🏆 Top ${toNotify.length} coincidencias (balanceadas por portal):`);
  for (const job of toNotify) {
    console.log(
      `  [${job.portal}] (${job.score} pts) ${job.trackEmoji || ''} ${job.trackLabel || ''} | ${job.title} — ${job.company} (${job.location} · ${job.modality})`,
    );
    if (job.cvHint) console.log(`     CV sugerido: ${job.cvHint}`);
    if (job.experience) console.log(`     Experiencia: ${job.experience}`);
    if (job.languageNote) console.log(`     Idioma: ${job.languageNote}`);
    if (job.aiNote) console.log(`     IA: ${job.aiNote}`);
    console.log(`     URL: ${job.url}`);
  }

  if (!dryRun) {
    let notified = 0;
    if (config.telegramBotToken && config.telegramChatId && toNotify.length > 0) {
      for (const job of toNotify) {
        try {
          const msg = await sendMessage(config.telegramChatId, formatJobCard(job), {
            reply_markup: buildJobKeyboard(job, { interactive: false }),
          });
          defaultStore.updateJobStatus(job.id, 'notified', { telegramMessageId: msg.message_id });
          notified++;
          await sleep(350);
        } catch (err) {
          console.error(`Error enviando oferta #${job.id} a Telegram:`, err.message);
        }
      }

      const remaining = Math.max(0, unnotifiedPool.length - notified);
      const portalsSent = [...new Set(toNotify.map((j) => j.portal))].join(', ');
      const summaryLines = [
        `📊 <b>Job Radar — Resumen (${isCi ? 'GitHub Actions' : 'CLI'})</b>`,
        `• Escaneadas: <b>${result.totalScanned}</b> · Nuevas: <b>${result.newJobs.length}</b> · Enviadas: <b>${notified}</b>`,
        `• Portales en este envío: <b>${escapeHtml(portalsSent)}</b>`,
      ];
      if (remaining > 0) {
        summaryLines.push(`• Guardadas adicionales en historial: <b>${remaining}</b>`);
      }
      if (result.warnings.length > 0) {
        summaryLines.push(`⚠️ Avisos (${result.warnings.length}): ${escapeHtml(result.warnings.slice(0, 3).join(' | '))}`);
      }
      await sendMessage(config.telegramChatId, summaryLines.join('\n')).catch((err) =>
        console.error('Error enviando resumen:', err.message),
      );
      console.log(`\n📩 Enviadas ${notified} ofertas a Telegram.`);
    } else if (!config.telegramBotToken || !config.telegramChatId) {
      console.log('\nℹ️ TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID no configurados: omitiendo envío a Telegram.');
    }

    defaultStore.recordRun({
      startedAt: result.startedAt,
      finishedAt: new Date().toISOString(),
      totalScanned: result.totalScanned,
      newSaved: result.newJobs.length,
      notified,
      warnings: result.warnings,
    });
  }
}

main().catch((err) => {
  console.error('❌ Error fatal en Job Radar:', err);
  process.exit(1);
});
