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

export async function scrapeJobicy() {
  const tags = profile.searchQueries?.jobicyTags || ['qa', 'php', 'laravel', 'security'];
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();
  const maxAgeHours = config.maxAgeDays * 24;

  const urls = [
    'https://jobicy.com/api/v2/remote-jobs?count=40&geo=latam',
    ...tags.map((tag) => `https://jobicy.com/api/v2/remote-jobs?count=25&tag=${encodeURIComponent(tag)}`),
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        warnings.push(`Jobicy HTTP ${res.status}`);
        await sleep(300);
        continue;
      }

      const json = await res.json();
      for (const item of json?.jobs || []) {
        const externalId = String(item.id || '').trim();
        const title = cleanText(item.jobTitle);
        if (!externalId || !title || seenIds.has(externalId)) continue;

        const { ageHours, publishedText } = formatAgeFromIso(item.pubDate);
        if (ageHours !== null && ageHours > maxAgeHours) continue;

        const descPlain = htmlToPlain(item.jobDescription || item.jobExcerpt);
        const salary =
          item.annualSalaryMin && item.annualSalaryMax
            ? `${item.salaryCurrency || 'USD'} ${item.annualSalaryMin} - ${item.annualSalaryMax}/año`
            : '';

        seenIds.add(externalId);
        jobs.push({
          portal: 'jobicy',
          external_id: externalId,
          title,
          company: cleanText(item.companyName) || 'Empresa en Jobicy',
          location: cleanText(item.jobGeo) || 'Anywhere',
          modality: 'Remoto',
          salary,
          publishedText,
          ageHours,
          summary: buildShortSummary(descPlain),
          experience: extractExperienceFromText(descPlain),
          applicantsCount: null,
          url: item.url,
          seniority: cleanText(item.jobLevel),
          snippet: descPlain.slice(0, 700),
          fullText: descPlain,
        });
      }
    } catch (err) {
      warnings.push(`Jobicy error: ${err.message}`);
    }
    await sleep(250);
  }

  return { jobs, warnings };
}
