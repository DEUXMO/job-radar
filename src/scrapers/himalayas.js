import * as cheerio from 'cheerio';
import { config } from '../config.js';
import { buildShortSummary, cleanText, extractExperienceFromText } from '../details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function htmlToPlain(html) {
  if (!html) return '';
  return cleanText(cheerio.load(String(html))('body').text());
}

function formatAgeFromUnix(unixSec) {
  const sec = Number(unixSec);
  if (!Number.isFinite(sec) || sec <= 0) return { ageHours: null, publishedText: 'Reciente' };
  const ageHours = Math.max(0, Math.round(((Date.now() - sec * 1000) / (3600 * 1000)) * 10) / 10);
  if (ageHours < 24) {
    const h = Math.max(1, Math.round(ageHours));
    return { ageHours, publishedText: `Hace ${h} ${h === 1 ? 'hora' : 'horas'}` };
  }
  const d = Math.round(ageHours / 24);
  return { ageHours, publishedText: `Hace ${d} ${d === 1 ? 'día' : 'días'}` };
}

function formatSalary(item) {
  const min = Number(item.minSalary);
  const max = Number(item.maxSalary);
  const curr = item.currency || 'USD';
  if (Number.isFinite(min) && min > 0 && Number.isFinite(max) && max > 0) {
    return `${curr} ${min.toLocaleString('en-US')} - ${max.toLocaleString('en-US')}`;
  }
  if (Number.isFinite(min) && min > 0) return `${curr} ${min.toLocaleString('en-US')}+`;
  return '';
}

export async function scrapeHimalayas() {
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();
  const maxAgeHours = config.maxAgeDays * 24;

  // Fetch up to 3 pages (60 most recent remote jobs)
  for (let offset = 0; offset <= 40; offset += 20) {
    const url = `https://himalayas.app/jobs/api?limit=20&offset=${offset}`;
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        warnings.push(`Himalayas HTTP ${res.status} (offset=${offset})`);
        break;
      }

      const json = await res.json();
      const list = json?.jobs || [];
      if (list.length === 0) break;

      for (const item of list) {
        const externalId = cleanText(item.guid || item.applicationLink);
        const title = cleanText(item.title);
        if (!externalId || !title || seenIds.has(externalId)) continue;

        const { ageHours, publishedText } = formatAgeFromUnix(item.pubDate);
        if (ageHours !== null && ageHours > maxAgeHours) continue;

        const locations = Array.isArray(item.locationRestrictions) && item.locationRestrictions.length > 0
          ? item.locationRestrictions.join(', ')
          : 'Worldwide';

        const descPlain = htmlToPlain(item.description || item.excerpt);
        const seniority = Array.isArray(item.seniority) ? item.seniority.join(', ') : cleanText(item.seniority);

        seenIds.add(externalId);
        jobs.push({
          portal: 'himalayas',
          external_id: externalId,
          title,
          company: cleanText(item.companyName) || 'Empresa en Himalayas',
          location: locations,
          modality: 'Remoto',
          salary: formatSalary(item),
          publishedText,
          ageHours,
          summary: buildShortSummary(item.excerpt || descPlain),
          experience: extractExperienceFromText(descPlain),
          applicantsCount: null,
          url: item.applicationLink || item.guid,
          seniority,
          snippet: `${(item.categories || []).join(' ')} ${item.excerpt || descPlain}`.trim().slice(0, 700),
          fullText: descPlain,
        });
      }
    } catch (err) {
      warnings.push(`Himalayas error: ${err.message}`);
      break;
    }
    await sleep(250);
  }

  return { jobs, warnings };
}
