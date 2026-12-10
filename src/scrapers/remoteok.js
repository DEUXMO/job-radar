import * as cheerio from 'cheerio';
import { config } from '../config.js';
import { buildShortSummary, cleanText, extractExperienceFromText } from '../details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

function htmlToPlain(html) {
  if (!html) return '';
  return cleanText(cheerio.load(String(html))('body').text());
}

function formatAgeFromIso(isoStr) {
  const ts = Date.parse(isoStr);
  if (!Number.isFinite(ts)) return { ageHours: null, publishedText: 'Reciente' };
  const ageHours = Math.max(0, Math.round(((Date.now() - ts) / (3600 * 1000)) * 10) / 10);
  if (ageHours < 24) {
    const h = Math.max(1, Math.round(ageHours));
    return { ageHours, publishedText: `Hace ${h} ${h === 1 ? 'hora' : 'horas'}` };
  }
  const d = Math.round(ageHours / 24);
  return { ageHours, publishedText: `Hace ${d} ${d === 1 ? 'día' : 'días'}` };
}

function formatSalary(minSal, maxSal) {
  const min = Number(minSal);
  const max = Number(maxSal);
  if (Number.isFinite(min) && min > 0 && Number.isFinite(max) && max > 0) {
    return `USD $${min.toLocaleString('en-US')} - $${max.toLocaleString('en-US')}/año`;
  }
  if (Number.isFinite(min) && min > 0) return `USD $${min.toLocaleString('en-US')}+/año`;
  return '';
}

export async function scrapeRemoteOK() {
  const jobs = [];
  const warnings = [];
  const maxAgeHours = config.maxAgeDays * 24;

  try {
    const res = await fetch('https://remoteok.com/api', {
      headers: HEADERS,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      warnings.push(`RemoteOK HTTP ${res.status}`);
      return { jobs, warnings };
    }

    const data = await res.json();
    const list = Array.isArray(data) ? data.slice(1) : [];

    for (const item of list) {
      const externalId = String(item.id || '').trim();
      const title = cleanText(item.position);
      if (!externalId || !title) continue;

      const { ageHours, publishedText } = formatAgeFromIso(item.date);
      if (ageHours !== null && ageHours > maxAgeHours) continue;

      const descPlain = htmlToPlain(item.description);
      const tags = Array.isArray(item.tags) ? item.tags.join(' ') : '';

      jobs.push({
        portal: 'remoteok',
        external_id: externalId,
        title,
        company: cleanText(item.company) || 'Empresa en RemoteOK',
        location: cleanText(item.location) || 'Worldwide',
        modality: 'Remoto',
        salary: formatSalary(item.salary_min, item.salary_max),
        publishedText,
        ageHours,
        summary: buildShortSummary(descPlain),
        experience: extractExperienceFromText(descPlain),
        applicantsCount: null,
        url: item.url || item.apply_url || `https://remoteok.com/remote-jobs/${externalId}`,
        snippet: `${tags} ${descPlain}`.trim().slice(0, 700),
        fullText: descPlain,
      });
    }
  } catch (err) {
    warnings.push(`RemoteOK error: ${err.message}`);
  }

  return { jobs, warnings };
}
