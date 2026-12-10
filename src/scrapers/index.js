import { config } from '../config.js';
import { enrichJobDetails, parseExperienceYears } from '../details.js';
import { checkLanguageFit, evaluateJob } from '../matcher.js';
import { defaultStore } from '../store.js';
import { scrapeComputrabajo } from './computrabajo.js';
import { scrapeElempleo } from './elempleo.js';
import { scrapeGetonbrd } from './getonbrd.js';
import { scrapeHimalayas } from './himalayas.js';
import { scrapeJobicy } from './jobicy.js';
import { scrapeMagneto } from './magneto.js';
import { scrapeMitrabajo } from './mitrabajo.js';
import { scrapeRemotive } from './remotive.js';

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await worker(items[i], i);
    }
  }

  const count = Math.min(concurrency, Math.max(1, items.length));
  await Promise.all(Array.from({ length: count }, () => runWorker()));
  return results;
}

/**
 * Runs all enabled HTTP/API scrapers in parallel, evaluates against the multi-track profile,
 * enriches top candidates with controlled concurrency, and persists unseen matches.
 */
export async function runSearch({ dryRun = false, store = defaultStore } = {}) {
  const startedAt = new Date().toISOString();
  const warnings = [];
  const rawJobs = [];
  const byPortal = {};

  const tasks = [];
  if (config.enableGetonbrd) tasks.push(['getonbrd', scrapeGetonbrd]);
  if (config.enableComputrabajo) tasks.push(['computrabajo', scrapeComputrabajo]);
  if (config.enableElempleo) tasks.push(['elempleo', scrapeElempleo]);
  if (config.enableMagneto) tasks.push(['magneto', scrapeMagneto]);
  if (config.enableMitrabajo) tasks.push(['mitrabajo', scrapeMitrabajo]);
  if (config.enableRemotive) tasks.push(['remotive', scrapeRemotive]);
  if (config.enableJobicy) tasks.push(['jobicy', scrapeJobicy]);
  if (config.enableHimalayas) tasks.push(['himalayas', scrapeHimalayas]);

  const settled = await Promise.allSettled(
    tasks.map(async ([name, fn]) => {
      const res = await fn();
      return { name, res };
    }),
  );

  for (let i = 0; i < settled.length; i++) {
    const item = settled[i];
    const name = tasks[i][0];
    if (item.status === 'fulfilled') {
      const jobs = item.value.res.jobs || [];
      byPortal[name] = jobs.length;
      rawJobs.push(...jobs);
      warnings.push(...(item.value.res.warnings || []));
    } else {
      byPortal[name] = 0;
      warnings.push(`${name} falló: ${item.reason?.message || item.reason}`);
    }
  }

  // Deduplicate across queries within the run
  const deduped = new Map();
  for (const job of rawJobs) {
    const key = `${job.portal}:${job.external_id}`;
    if (!deduped.has(key)) {
      deduped.set(key, job);
    }
  }

  const accepted = [];
  const rejectedReasons = {};

  for (const job of deduped.values()) {
    const evaluation = evaluateJob(job);
    if (!evaluation.accepted) {
      const reason = evaluation.rejectReason || 'Descartada';
      rejectedReasons[reason] = (rejectedReasons[reason] || 0) + 1;
      continue;
    }

    accepted.push({
      ...job,
      score: evaluation.score,
      trackId: evaluation.trackId,
      trackLabel: evaluation.trackLabel,
      trackEmoji: evaluation.trackEmoji,
      cvHint: evaluation.cvHint,
      languageNote: evaluation.languageNote,
      matchedKeywords: evaluation.matchedKeywords,
      ageHours: evaluation.ageHours,
      applicantsCount: evaluation.applicantsCount,
    });
  }

  // Sort before enrichment and cap enrichment to top 35 unseen candidates to keep CI fast
  accepted.sort((a, b) => b.score - a.score);

  const candidatesToEnrich = accepted
    .filter((m) => dryRun || !store.getJobByExternalId(m.portal, m.external_id))
    .slice(0, 35);

  await mapWithConcurrency(candidatesToEnrich, 4, async (match) => {
    const details = await enrichJobDetails(match);
    if (details.summary) match.summary = details.summary;
    if (details.experience) match.experience = details.experience;
    if (match.applicantsCount === null && details.applicantsCount !== null) {
      match.applicantsCount = details.applicantsCount;
    }
    match.educationFit = details.educationFit || { ok: true, reason: null };

    if (!match.languageNote && details.fullText) {
      const lang = checkLanguageFit(details.fullText);
      if (lang.note) {
        match.languageNote = lang.note;
        match.score -= lang.penalty;
      }
    }

    const expYears = parseExperienceYears(match.experience);
    match.expYears = expYears;
    if (expYears !== null) {
      if (expYears <= config.preferMaxExpYears) {
        match.score += 18;
        match.matchedKeywords = [
          ...new Set([...(match.matchedKeywords || []), `exp≤${config.preferMaxExpYears}a`]),
        ];
      } else if (expYears > config.maxAcceptableExpYears) {
        match.score -= 22;
      }
    }
  });

  const finalMatches = candidatesToEnrich.filter((m) => {
    if (m.educationFit && !m.educationFit.ok) {
      const reason = m.educationFit.reason || 'Formación fuera de TI';
      rejectedReasons[reason] = (rejectedReasons[reason] || 0) + 1;
      return false;
    }
    if (config.strictMaxExpYears && m.expYears !== null && m.expYears > config.maxAcceptableExpYears) {
      const reason = `Experiencia > ${config.maxAcceptableExpYears} años`;
      rejectedReasons[reason] = (rejectedReasons[reason] || 0) + 1;
      return false;
    }
    if (m.expYears !== null && m.expYears >= 5) {
      const reason = `Experiencia alta (${m.experience})`;
      rejectedReasons[reason] = (rejectedReasons[reason] || 0) + 1;
      return false;
    }
    return true;
  });

  finalMatches.sort((a, b) => {
    const aRecent = a.ageHours !== null && a.ageHours < config.preferUnderHours ? 1 : 0;
    const bRecent = b.ageHours !== null && b.ageHours < config.preferUnderHours ? 1 : 0;
    if (bRecent !== aRecent) return bRecent - aRecent;

    const aExpOk = a.expYears !== null && a.expYears <= config.preferMaxExpYears ? 1 : 0;
    const bExpOk = b.expYears !== null && b.expYears <= config.preferMaxExpYears ? 1 : 0;
    if (bExpOk !== aExpOk) return bExpOk - aExpOk;

    return b.score - a.score;
  });

  const newJobs = [];
  if (!dryRun) {
    for (const match of finalMatches) {
      const { inserted, job } = store.upsertJob(match);
      if (inserted) {
        newJobs.push(job);
      }
    }
    store.pruneOldRecords();
  }

  return {
    startedAt,
    byPortal,
    totalScanned: deduped.size,
    acceptedCount: finalMatches.length,
    acceptedMatches: finalMatches,
    newJobs,
    rejectedReasons,
    warnings,
  };
}
