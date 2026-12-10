import * as cheerio from 'cheerio';
import { profile } from '../config.js';
import { cleanText, extractApplicantsCount } from '../details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'es-CO,es;q=0.9',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function extractIdFromHref(href) {
  const pathOnly = String(href || '').split('?')[0].split('#')[0];
  const m = pathOnly.match(/-(\d+)\/?$/);
  if (m) return m[1];
  return pathOnly.replace(/[^a-zA-Z0-9_-]/g, '').slice(-32);
}

export async function scrapeElempleo() {
  const baseUrl = 'https://www.elempleo.com';
  const queries = profile.searchQueries?.elempleo || ['analista funcional', 'analista qa'];
  const scopes = [
    { path: '/co/ofertas-empleo/trabajo-remoto', defaultModality: 'Remoto' },
    { path: '/co/ofertas-empleo/', defaultModality: 'Presencial / por definir' },
  ];

  const jobs = [];
  const warnings = [];
  const seenIds = new Set();

  for (const scope of scopes) {
    for (const query of queries) {
      const url = `${baseUrl}${scope.path}?trabajo=${encodeURIComponent(query)}`;
      try {
        const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
        if (!res.ok) {
          warnings.push(`ElEmpleo HTTP ${res.status} en "${query}"`);
          await sleep(500);
          continue;
        }

        const html = await res.text();
        const $ = cheerio.load(html);

        $('.result-item').each((_, el) => {
          const card = $(el);
          const linkEl = card.find('a.js-offer-title').first();
          const title = cleanText(linkEl.text() || linkEl.attr('title'));
          let href = cleanText(linkEl.attr('href'));
          if (!title || !href) return;

          href = href.split('?')[0].split('#')[0];
          const externalId = extractIdFromHref(href);
          if (!externalId || seenIds.has(externalId)) return;

          const company = cleanText(card.find('.js-offer-company').first().text());
          const city = cleanText(card.find('.js-offer-city').first().text());
          const salary = cleanText(card.find('.js-offer-salary').first().text());
          const publishedText = cleanText(card.find('.js-offer-date').first().text());
          const modality =
            cleanText(card.find('.js-work-modality').first().text()).replace(/^-\s*/, '') ||
            scope.defaultModality;
          const cardText = cleanText(card.text());

          seenIds.add(externalId);
          jobs.push({
            portal: 'elempleo',
            external_id: externalId,
            title,
            company: company || 'Empresa confidencial',
            location: city || (scope.defaultModality === 'Remoto' ? 'Remoto Colombia' : 'Colombia'),
            modality,
            salary,
            publishedText,
            applicantsCount: extractApplicantsCount(cardText),
            url: href.startsWith('http') ? href : `${baseUrl}${href}`,
            snippet: `${title} ${modality} ${city}`.trim(),
          });
        });
      } catch (err) {
        warnings.push(`ElEmpleo error ("${query}"): ${err.message}`);
      }
      await sleep(500);
    }
  }

  return { jobs, warnings };
}
