import * as cheerio from 'cheerio';
import { config } from '../config.js';
import { buildShortSummary, cleanText, extractExperienceFromText } from '../details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/rss+xml, application/xml, text/xml',
};

function htmlToPlain(html) {
  if (!html) return '';
  return cleanText(cheerio.load(String(html))('body').text());
}

function formatAgeFromDate(dateStr) {
  const ts = Date.parse(dateStr);
  if (!Number.isFinite(ts)) return { ageHours: null, publishedText: 'Reciente' };
  const ageHours = Math.max(0, Math.round(((Date.now() - ts) / (3600 * 1000)) * 10) / 10);
  if (ageHours < 24) {
    const h = Math.max(1, Math.round(ageHours));
    return { ageHours, publishedText: `Hace ${h} ${h === 1 ? 'hora' : 'horas'}` };
  }
  const d = Math.round(ageHours / 24);
  return { ageHours, publishedText: `Hace ${d} ${d === 1 ? 'día' : 'días'}` };
}

export async function scrapeWeWorkRemotely() {
  const jobs = [];
  const warnings = [];
  const maxAgeHours = config.maxAgeDays * 24;

  try {
    const res = await fetch('https://weworkremotely.com/remote-jobs.rss', {
      headers: HEADERS,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      warnings.push(`WeWorkRemotely HTTP ${res.status}`);
      return { jobs, warnings };
    }

    const xml = await res.text();
    const $ = cheerio.load(xml, { xmlMode: true });

    $('item').each((_, el) => {
      const item = $(el);
      const rawTitle = cleanText(item.find('title').text());
      const rawLink = cleanText(item.find('link').text()).split('?')[0];
      if (!rawTitle || !rawLink) return;

      const { ageHours, publishedText } = formatAgeFromDate(cleanText(item.find('pubDate').text()));
      if (ageHours !== null && ageHours > maxAgeHours) return;

      // WWR titles follow "Company: Role Title"
      const colonIdx = rawTitle.indexOf(':');
      const company = colonIdx > 0 ? rawTitle.slice(0, colonIdx).trim() : 'Empresa en WWR';
      const title = colonIdx > 0 ? rawTitle.slice(colonIdx + 1).trim() : rawTitle;

      const region = cleanText(item.find('region').text()) || 'Worldwide';
      const category = cleanText(item.find('category').text());
      const descPlain = htmlToPlain(item.find('description').text());
      const slugMatch = rawLink.match(/\/remote-jobs\/([^/?#]+)/);
      const externalId = slugMatch ? slugMatch[1] : rawLink.slice(-40);

      jobs.push({
        portal: 'weworkremotely',
        external_id: externalId,
        title,
        company,
        location: region,
        modality: 'Remoto',
        salary: '',
        publishedText,
        ageHours,
        summary: buildShortSummary(descPlain),
        experience: extractExperienceFromText(descPlain),
        applicantsCount: null,
        url: rawLink,
        snippet: `${category} ${descPlain}`.trim().slice(0, 700),
        fullText: descPlain,
      });
    });
  } catch (err) {
    warnings.push(`WeWorkRemotely error: ${err.message}`);
  }

  return { jobs, warnings };
}
