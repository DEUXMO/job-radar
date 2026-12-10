import * as cheerio from 'cheerio';
import { config, profile } from '../config.js';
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
  if (ageHours < 1) return { ageHours, publishedText: `Hace ${Math.max(1, Math.round(ageHours * 60))} min` };
  if (ageHours < 24) {
    const h = Math.round(ageHours);
    return { ageHours, publishedText: `Hace ${h} ${h === 1 ? 'hora' : 'horas'}` };
  }
  const d = Math.round(ageHours / 24);
  return { ageHours, publishedText: `Hace ${d} ${d === 1 ? 'día' : 'días'}` };
}

function toStringList(val) {
  if (!val) return [];
  const raw = Array.isArray(val) ? val : Array.isArray(val.data) ? val.data : typeof val === 'string' ? [val] : [];
  return raw
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        return String(item.attributes?.name || item.name || item.id || '').trim();
      }
      return '';
    })
    .filter(Boolean);
}

function formatUsdSalary(minSal, maxSal) {
  const min = Number(minSal);
  const max = Number(maxSal);
  if (Number.isFinite(min) && min > 0 && Number.isFinite(max) && max > 0) {
    return `USD $${min.toLocaleString('en-US')} - $${max.toLocaleString('en-US')}`;
  }
  if (Number.isFinite(min) && min > 0) return `USD $${min.toLocaleString('en-US')}+`;
  if (Number.isFinite(max) && max > 0) return `Hasta USD $${max.toLocaleString('en-US')}`;
  return '';
}

export async function scrapeGetonbrd() {
  const queries = profile.searchQueries?.getonbrd || ['qa', 'business analyst', 'laravel'];
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();
  const maxAgeHours = config.maxAgeDays * 24;

  for (const query of queries) {
    const url = `https://www.getonbrd.com/api/v0/search/jobs?query=${encodeURIComponent(query)}&per_page=20&page=1&expand=${encodeURIComponent('["company","seniority"]')}`;
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        warnings.push(`Get on Board HTTP ${res.status} en "${query}"`);
        await sleep(400);
        continue;
      }

      const json = await res.json();
      for (const item of json?.data || []) {
        const externalId = String(item.id || '').trim();
        const attrs = item.attributes || {};
        const title = cleanText(attrs.title);
        if (!externalId || !title || seenIds.has(externalId)) continue;

        const { ageHours, publishedText } = formatAgeFromUnix(attrs.published_at);
        if (ageHours !== null && ageHours > maxAgeHours) continue;

        const countries = toStringList(attrs.countries);
        const cities = toStringList(attrs.location_cities);
        const zone = cleanText(attrs.remote_zone);
        const locationParts = [...cities, ...countries];
        if (attrs.remote && zone) locationParts.push(zone);
        const location =
          locationParts.length > 0
            ? [...new Set(locationParts)].join(', ')
            : attrs.remote
              ? 'Remoto (LATAM)'
              : '';

        const descPlain = htmlToPlain(attrs.description);
        const funcsPlain = htmlToPlain(attrs.functions);
        const combinedDesc = [descPlain, funcsPlain].filter(Boolean).join(' ');

        seenIds.add(externalId);
        jobs.push({
          portal: 'getonbrd',
          external_id: externalId,
          title,
          company: cleanText(attrs.company?.data?.attributes?.name) || 'Empresa en Get on Board',
          location,
          modality: attrs.remote ? 'Remoto' : cleanText(attrs.modality) || 'Híbrido / Presencial',
          salary: formatUsdSalary(attrs.min_salary, attrs.max_salary),
          publishedText,
          ageHours,
          summary: buildShortSummary(combinedDesc),
          experience: extractExperienceFromText(combinedDesc),
          applicantsCount: Number.isFinite(Number(attrs.applications_count))
            ? Number(attrs.applications_count)
            : null,
          url: item.links?.public_url || `https://www.getonbrd.com/jobs/${encodeURIComponent(externalId)}`,
          seniority: cleanText(attrs.seniority?.data?.attributes?.name),
          snippet: combinedDesc.slice(0, 700),
          fullText: combinedDesc,
        });
      }
    } catch (err) {
      warnings.push(`Get on Board error ("${query}"): ${err.message}`);
    }
    await sleep(300);
  }

  return { jobs, warnings };
}
