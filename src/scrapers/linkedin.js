import * as cheerio from 'cheerio';
import { config, profile } from '../config.js';
import { cleanText } from '../details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'es-CO,es;q=0.9,en;q=0.7',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function computeAgeHoursFromDate(dateStr) {
  if (!dateStr) return null;
  const ts = Date.parse(dateStr);
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.round(((Date.now() - ts) / (3600 * 1000)) * 10) / 10);
}

function detectModality(title, location) {
  const lower = `${title} ${location}`.toLowerCase();
  if (lower.includes('remoto') || lower.includes('remote')) return 'Remoto';
  if (lower.includes('híbrido') || lower.includes('hibrido') || lower.includes('hybrid')) return 'Híbrido';
  return 'Presencial / por definir';
}

export async function scrapeLinkedIn() {
  const queries = profile.searchQueries?.linkedin || [
    'Analista Funcional',
    'Analista de Requerimientos',
    'Analista QA',
    'Desarrollador Laravel',
    'Ciberseguridad',
  ];
  const maxSeconds = Math.max(86400, Math.round(config.maxAgeDays * 86400));
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();

  for (const query of queries) {
    const url =
      `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search` +
      `?keywords=${encodeURIComponent(query)}&location=Colombia&f_TPR=r${maxSeconds}&start=0`;

    try {
      let res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (res.status === 429) {
        await sleep(2500);
        res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      }
      if (res.status === 429) {
        warnings.push(`LinkedIn límite temporal (429) en "${query}"`);
        break;
      }
      if (!res.ok) {
        warnings.push(`LinkedIn HTTP ${res.status} en "${query}"`);
        await sleep(1200);
        continue;
      }

      const html = await res.text();
      const $ = cheerio.load(html);

      $('li').each((_, el) => {
        const card = $(el);
        const urn = cleanText(card.find('[data-entity-urn]').attr('data-entity-urn'));
        const idMatch = urn.match(/jobPosting:(\d+)/);
        const hrefRaw = cleanText(card.find('a.base-card__full-link').attr('href'));
        const urlIdMatch = hrefRaw.match(/-(\d+)(?:\?|$)/);
        const externalId = idMatch?.[1] || urlIdMatch?.[1] || '';

        const title = cleanText(card.find('h3.base-search-card__title').text());
        if (!externalId || !title || seenIds.has(externalId)) return;

        const company = cleanText(card.find('h4.base-search-card__subtitle').text()) || 'Empresa en LinkedIn';
        const location = cleanText(card.find('span.job-search-card__location').text()) || 'Colombia';
        const timeEl = card.find('time').first();
        const dateIso = cleanText(timeEl.attr('datetime'));
        const publishedText = cleanText(timeEl.text()) || 'Reciente';
        const ageHours = computeAgeHoursFromDate(dateIso);
        const cleanUrl = hrefRaw
          ? hrefRaw.split('?')[0]
          : `https://co.linkedin.com/jobs/view/${externalId}`;

        seenIds.add(externalId);
        jobs.push({
          portal: 'linkedin',
          external_id: externalId,
          title,
          company,
          location,
          modality: detectModality(title, location),
          salary: '',
          publishedText,
          ageHours,
          applicantsCount: null,
          url: cleanUrl,
          snippet: `${title} ${company} ${location}`.trim(),
        });
      });
    } catch (err) {
      warnings.push(`LinkedIn error ("${query}"): ${err.message}`);
    }

    await sleep(800);
  }

  return { jobs, warnings };
}
