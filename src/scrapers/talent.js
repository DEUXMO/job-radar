import * as cheerio from 'cheerio';
import { profile } from '../config.js';
import { buildShortSummary, cleanText, extractApplicantsCount, extractExperienceFromText } from '../details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'es-CO,es;q=0.9',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function computeAgeHoursFromIso(isoStr) {
  if (!isoStr) return null;
  const ts = Date.parse(isoStr);
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.round(((Date.now() - ts) / (3600 * 1000)) * 10) / 10);
}

export async function scrapeTalent() {
  const baseUrl = 'https://co.talent.com';
  const queries = profile.searchQueries?.talent || [
    'analista funcional',
    'analista de requerimientos',
    'analista qa',
    'desarrollador laravel',
    'ciberseguridad',
  ];
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();

  for (const query of queries) {
    const url = `${baseUrl}/jobs?k=${encodeURIComponent(query)}&l=Colombia`;
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        warnings.push(`Talent.com HTTP ${res.status} en "${query}"`);
        await sleep(500);
        continue;
      }

      const html = await res.text();
      const $ = cheerio.load(html);

      $('[data-new-id]').each((_, el) => {
        const wrapper = $(el);
        const externalId = cleanText(wrapper.attr('data-new-id') || wrapper.attr('data-job-id'));
        if (!externalId || seenIds.has(externalId)) return;

        const title = cleanText(wrapper.find('h2[class*="JobCard_title"], h2').first().text());
        if (!title) return;

        const company =
          cleanText(wrapper.find('span[class*="JobCard_company"]').first().text()) ||
          'Empresa en Talent.com';

        const metaText = cleanText(wrapper.find('address[class*="JobCard_meta"]').first().text());
        const locPart = metaText.includes('•')
          ? cleanText(metaText.split('•').slice(1).join(' '))
          : metaText || 'Colombia';

        const timeEl = wrapper.find('time').first();
        const dateTimeIso = cleanText(timeEl.attr('datetime') || timeEl.attr('dateTime'));
        const publishedText =
          cleanText(timeEl.text()).replace(/^Última actualización:\s*/i, '') || 'Reciente';
        const ageHours = computeAgeHoursFromIso(dateTimeIso);

        const snippetEl = wrapper.find('p[class*="snippet"]').first().clone();
        snippetEl.find('a').remove();
        const rawSnippet = cleanText(snippetEl.text()).replace(/^Descripción\s*/i, '');

        const cardText = cleanText(wrapper.text());
        const lower = cardText.toLowerCase();
        const modality = lower.includes('remoto')
          ? 'Remoto'
          : lower.includes('híbrido') || lower.includes('hibrido')
            ? 'Híbrido'
            : 'Presencial / por definir';

        const salaryMatch = cardText.match(/\$\s?[\d.,]+(?:\s*-\s*\$\s?[\d.,]+)?/);
        const salary = salaryMatch ? salaryMatch[0] : '';

        seenIds.add(externalId);
        jobs.push({
          portal: 'talent',
          external_id: externalId,
          title,
          company,
          location: locPart || 'Colombia',
          modality,
          salary,
          publishedText,
          ageHours,
          summary: buildShortSummary(rawSnippet),
          experience: extractExperienceFromText(rawSnippet),
          applicantsCount: extractApplicantsCount(cardText),
          url: `${baseUrl}/view?id=${encodeURIComponent(externalId)}`,
          snippet: rawSnippet || cardText.slice(0, 350),
          fullText: rawSnippet,
        });
      });
    } catch (err) {
      warnings.push(`Talent.com error ("${query}"): ${err.message}`);
    }
    await sleep(500);
  }

  return { jobs, warnings };
}
