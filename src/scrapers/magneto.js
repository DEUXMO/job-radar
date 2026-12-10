import * as cheerio from 'cheerio';
import { profile } from '../config.js';
import { cleanText, extractApplicantsCount } from '../details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'es-CO,es;q=0.9',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function extractIdFromUrl(href) {
  const pathOnly = String(href || '').split('?')[0].split('#')[0];
  const m = pathOnly.match(/-(\d+)\/?$/);
  if (m) return m[1];
  return pathOnly.replace(/[^a-zA-Z0-9_-]/g, '').slice(-32);
}

export async function scrapeMagneto() {
  const baseUrl = 'https://www.magneto365.com';
  const cities = profile.searchQueries?.magnetoCities || ['cartagena', 'bogota', 'medellin'];
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();

  for (const city of cities) {
    const url = `${baseUrl}/co/trabajos/ofertas-empleo-en-${encodeURIComponent(city)}`;
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        warnings.push(`Magneto HTTP ${res.status} en ${city}`);
        continue;
      }

      const html = await res.text();
      const $ = cheerio.load(html);

      $('article[class*="mg_job_card_desktop_magneto-ui-card-jobs"]').each((_, el) => {
        const card = $(el);
        const linkEl = card.find('h2 a[href*="/co/empleos/"]').first();
        const title = cleanText(linkEl.text() || linkEl.attr('title') || card.attr('aria-label'));
        const href = cleanText(linkEl.attr('href'));
        if (!title || !href) return;

        const externalId = extractIdFromUrl(href);
        if (!externalId || seenIds.has(externalId)) return;

        const subline = cleanText(card.find('h3').first().text());
        const [rawCompany] = subline.split('|');
        const company = cleanText(rawCompany) || 'Empresa en Magneto';
        const pTags = card
          .find('p')
          .map((__, p) => cleanText($(p).text()))
          .get()
          .filter(Boolean);

        const salary = (pTags[0] || '').replace(/,\s*$/, '').trim();
        const location = pTags[1] || city;
        const publishedText = cleanText(card.find('[class*="published"]').first().text());
        const cardText = cleanText(card.text());
        const lower = cardText.toLowerCase();
        const modality = lower.includes('remoto')
          ? 'Remoto'
          : lower.includes('híbrido') || lower.includes('hibrido')
            ? 'Híbrido'
            : 'Presencial / por definir';

        seenIds.add(externalId);
        jobs.push({
          portal: 'magneto',
          external_id: externalId,
          title,
          company,
          location,
          modality,
          salary,
          publishedText,
          applicantsCount: extractApplicantsCount(cardText),
          url: href.startsWith('http') ? href : `${baseUrl}${href}`,
          snippet: cardText.slice(0, 350),
        });
      });
    } catch (err) {
      warnings.push(`Magneto error (${city}): ${err.message}`);
    }
    await sleep(300);
  }

  return { jobs, warnings };
}
