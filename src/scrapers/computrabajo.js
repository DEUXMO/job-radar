import * as cheerio from 'cheerio';
import { profile } from '../config.js';
import { cleanText, extractApplicantsCount } from '../details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'es-CO,es;q=0.9',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function detectModality(cardText) {
  const lower = cleanText(cardText).toLowerCase();
  if (lower.includes('remoto') || lower.includes('teletrabajo') || lower.includes('desde casa')) {
    return 'Remoto';
  }
  if (lower.includes('híbrido') || lower.includes('hibrido')) {
    return 'Híbrido';
  }
  return 'Presencial / por definir';
}

export async function scrapeComputrabajo() {
  const baseUrl = 'https://co.computrabajo.com';
  const slugs = profile.searchQueries?.computrabajo || ['analista-funcional', 'analista-qa'];
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();

  for (const slug of slugs) {
    const url = `${baseUrl}/trabajo-de-${slug}?by=publicationtime`;
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        warnings.push(`Computrabajo HTTP ${res.status} en "${slug}"`);
        await sleep(500);
        continue;
      }

      const html = await res.text();
      const $ = cheerio.load(html);

      $('article.box_offer').each((_, el) => {
        const card = $(el);
        const externalId = cleanText(card.attr('data-id') || card.attr('id'));
        if (!externalId || seenIds.has(externalId)) return;

        const appliedTag = card.find('[applied-offer-tag]');
        if (appliedTag.length && !appliedTag.hasClass('hide')) return;

        const linkEl = card.find('a.js-o-link').first();
        const title = cleanText(linkEl.text());
        let href = cleanText(linkEl.attr('href'));
        if (!title || !href) return;

        href = href.split('#')[0];
        const fullUrl = href.startsWith('http') ? href : `${baseUrl}${href}`;

        let company = cleanText(card.find('a[offer-grid-article-company-url]').first().text());
        if (!company) {
          const pCompany = card.find('p.dFlex').first().clone();
          pCompany.find('.star, .fx_none, .icon').remove();
          company = cleanText(pCompany.text());
        }

        const location = cleanText(card.find('p.fs16.fc_base:not(.dFlex) span.mr10').first().text());
        const salary = cleanText(card.find('.i_salary').first().parent().text());
        const publishedText = cleanText(card.find('p.fs13.fc_aux').first().text());
        const cardText = cleanText(card.text());

        seenIds.add(externalId);
        jobs.push({
          portal: 'computrabajo',
          external_id: externalId,
          title,
          company: company || 'Empresa confidencial',
          location: location || 'Colombia',
          modality: detectModality(cardText),
          salary,
          publishedText,
          applicantsCount: extractApplicantsCount(cardText),
          url: fullUrl,
          snippet: cardText.slice(0, 350),
        });
      });
    } catch (err) {
      warnings.push(`Computrabajo error ("${slug}"): ${err.message}`);
    }
    await sleep(500);
  }

  return { jobs, warnings };
}
