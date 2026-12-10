import * as cheerio from 'cheerio';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'es-CO,es;q=0.9,en;q=0.7',
};

export function cleanText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractApplicantsCount(text) {
  const norm = normalizeText(text);
  if (!norm) return null;

  let m = norm.match(
    /(?:mas de|more than|>|\+)\s*(\d+)\s*(?:postulantes?|candidatos?|inscritos?|aplicantes?|solicitantes?|applicants?)/,
  );
  if (m) return Number.parseInt(m[1], 10) + 1;

  m = norm.match(
    /(?:menos de|fewer than|less than|<|primeros?|first)\s*(\d+)\s*(?:postulantes?|candidatos?|inscritos?|aplicantes?|solicitantes?|applicants?)/,
  );
  if (m) return Math.max(0, Number.parseInt(m[1], 10) - 1);

  m = norm.match(/(\d+)\s*(?:postulantes?|candidatos?|inscritos?|aplicantes?|solicitantes?|applicants?)/);
  if (m) return Number.parseInt(m[1], 10);

  return null;
}

export function extractExperienceFromText(text) {
  const raw = cleanText(text);
  if (!raw) return null;
  const norm = normalizeText(raw);

  if (
    norm.includes('sin experiencia') ||
    norm.includes('no requiere experiencia') ||
    norm.includes('no se requiere experiencia')
  ) {
    return 'Sin experiencia';
  }

  if (
    norm.includes('menos de 1 ano de experiencia') ||
    norm.includes('menos de un ano de experiencia')
  ) {
    return 'Menos de 1 año de experiencia';
  }

  let m = norm.match(
    /experiencia(?:\s+[a-z]+){0,3}\s+(?:de\s+)?(?:al menos\s+)?(\d+(?:\s*(?:a|-|y)\s*\d+)?\s*(?:anos|ano|meses|mes))/,
  );
  if (m) {
    const qty = m[1].replace(/\banos\b/g, 'años').replace(/\bano\b/g, 'año');
    return `${qty} de experiencia`;
  }

  m = norm.match(/(\d+(?:\s*(?:a|-|y)\s*\d+)?\s*(?:anos|ano|meses|mes))\s+de\s+experiencia/);
  if (m) {
    const qty = m[1].replace(/\banos\b/g, 'años').replace(/\bano\b/g, 'año');
    return `${qty} de experiencia`;
  }

  m = norm.match(
    /(\d+\+?(?:\s*(?:-|to)\s*\d+)?\s*(?:years|year|months|month))\s+(?:of\s+)?(?:[\w-]+\s+){0,2}experience/,
  );
  if (m) {
    return (
      m[1]
        .replace(/\byears\b/g, 'años')
        .replace(/\byear\b/g, 'año')
        .replace(/\bmonths\b/g, 'meses')
        .replace(/\bmonth\b/g, 'mes') + ' de experiencia'
    );
  }

  return null;
}

export function parseExperienceYears(expText) {
  const norm = normalizeText(expText);
  if (!norm) return null;
  if (norm.includes('sin experiencia') || norm.includes('no requiere')) return 0;
  if (norm.includes('menos de 1 ano') || norm.includes('menos de un ano')) return 0.5;

  let m = norm.match(/(\d+)\s*(?:a|-|y)?\s*\d*\s*(?:meses|mes)/);
  if (m) return Math.round((Number.parseInt(m[1], 10) / 12) * 100) / 100;

  m = norm.match(/(\d+)\+?\s*(?:a|-|y|to)?\s*\d*\s*(?:anos|ano|years|year)/);
  if (m) return Number.parseInt(m[1], 10);

  return null;
}

const TECH_DEGREE_SIGNALS = [
  'ingenieria de sistemas',
  'ingeniero de sistemas',
  'ingenieria en sistemas',
  'ingeniero en sistemas',
  'ingenieria informatica',
  'ingeniero informatico',
  'ingenieria de software',
  'ingeniero de software',
  'desarrollo de software',
  'tecnologo en desarrollo',
  'tecnologia en desarrollo',
  'tecnologo en sistemas',
  'tecnologia en sistemas',
  'analisis y desarrollo de software',
  'adso',
  'adsi',
  'ciencias de la computacion',
  'computer science',
  'software engineering',
  'ingenieria electronica',
  'ingenieria telematica',
  'sistemas de informacion',
  'carreras afines a ti',
  'areas de tecnologia',
];

const NON_TECH_DEGREE_SIGNALS = [
  'ingenieria quimica',
  'ingeniero quimico',
  'ingenieria civil',
  'ingeniero civil',
  'ingenieria mecanica',
  'ingeniero mecanico',
  'ingenieria de alimentos',
  'ingeniero de alimentos',
  'contaduria publica',
  'contador publico',
  'administracion de empresas',
  'psicologia',
  'derecho',
  'enfermeria',
  'medicina',
  'odontologia',
  'arquitectura',
  'comunicacion social',
  'microbiologia',
  'quimica farmaceutica',
];

const DEGREE_CONTEXT_PATTERN =
  /(?:profesional|graduado|egresado|titulo|formacion|carrera|licenciado|estudios|tecnologo|ingeniero)\s+(?:en|de)\s+[^.;\n]{0,120}/g;

/**
 * Checks academic degree requirements ONLY inside sentences/clauses that actually
 * mention degrees, preventing false rejections when a tech job mentions domain words
 * like "finanzas", "marketing", or "derecho" in the business description.
 */
export function checkEducationFit(text) {
  const norm = normalizeText(text);
  if (!norm) return { ok: true, reason: null };

  if (TECH_DEGREE_SIGNALS.some((kw) => norm.includes(kw))) {
    return { ok: true, reason: null };
  }

  const degreeClauses = norm.match(DEGREE_CONTEXT_PATTERN) || [];
  if (degreeClauses.length === 0) {
    return { ok: true, reason: null };
  }

  const degreeText = degreeClauses.join(' ');
  const nonTechMatch = NON_TECH_DEGREE_SIGNALS.find((kw) => degreeText.includes(kw));
  if (nonTechMatch) {
    return {
      ok: false,
      reason: `Formación exclusiva fuera de TI (${nonTechMatch})`,
    };
  }

  return { ok: true, reason: null };
}

export function buildShortSummary(rawText, maxLen = 240) {
  let text = cleanText(rawText)
    .replace(
      /^(?:descripci[oó]n\s+de\s+la\s+oferta|descripci[oó]n\s+del\s+cargo|prop[oó]sito\s+del\s+cargo|job\s+description)\s*:?\s*/i,
      '',
    )
    .trim();
  if (!text) return null;

  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  let result = '';
  for (const s of sentences) {
    const candidate = result ? `${result} ${s}` : s;
    if (candidate.length <= maxLen) {
      result = candidate;
      if (result.length >= 130) break;
    } else {
      if (!result) result = s;
      break;
    }
  }

  if (result.length > maxLen) {
    const sliced = result.slice(0, maxLen - 1);
    const lastSpace = sliced.lastIndexOf(' ');
    result = `${(lastSpace > 80 ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`;
  }

  return result || null;
}

async function fetchComputrabajoDetails(job) {
  const res = await fetch(job.url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) return { summary: null, experience: null, applicantsCount: job.applicantsCount ?? null };

  const html = await res.text();
  const $ = cheerio.load(html);
  const offerBox = $('div[div-link="oferta"]').first();
  const descEl = offerBox.find('p.mbB').first().length
    ? offerBox.find('p.mbB').first()
    : offerBox.find('p').first();
  const descClone = descEl.clone();
  descClone.find('br').replaceWith(' ');
  const descText = cleanText(descClone.text());

  let experience = null;
  offerBox.find('ul.disc li').each((_, li) => {
    if (experience) return;
    const itemText = cleanText($(li).text());
    if (/experiencia/i.test(itemText)) {
      experience = extractExperienceFromText(itemText);
    }
  });
  if (!experience) experience = extractExperienceFromText(descText);

  const fullText = cleanText(offerBox.text());
  return {
    summary: buildShortSummary(descText),
    experience,
    applicantsCount: job.applicantsCount ?? extractApplicantsCount(fullText),
    educationFit: checkEducationFit(descText),
    fullText: descText,
  };
}

async function fetchElempleoDetails(job) {
  const res = await fetch(job.url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) return { summary: null, experience: null, applicantsCount: job.applicantsCount ?? null };

  const html = await res.text();
  const $ = cheerio.load(html);

  const paragraphs = [];
  $('.description-block p').each((_, p) => {
    const clone = $(p).clone();
    clone.find('br').replaceWith(' ');
    const txt = cleanText(clone.text());
    if (txt) paragraphs.push(txt);
  });
  const descText = cleanText(paragraphs.join(' '));

  let experience = null;
  $('.info-label').each((_, el) => {
    if (experience) return;
    if (/experiencia/i.test(cleanText($(el).text()))) {
      const parentClone = $(el).parent().clone();
      parentClone.find('.info-label').remove();
      experience = extractExperienceFromText(cleanText(parentClone.text()));
    }
  });
  if (!experience) {
    const dlMatch = html.match(/experience\s*:\s*'([^']+)'/i);
    if (dlMatch) experience = extractExperienceFromText(dlMatch[1]);
  }
  if (!experience) experience = extractExperienceFromText(descText);

  return {
    summary: buildShortSummary(descText),
    experience,
    applicantsCount: job.applicantsCount ?? extractApplicantsCount($('body').text()),
    educationFit: checkEducationFit(descText),
    fullText: descText,
  };
}

async function fetchMagnetoDetails(job) {
  const res = await fetch(job.url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) return { summary: null, experience: null, applicantsCount: job.applicantsCount ?? null };

  const html = await res.text();
  const $ = cheerio.load(html);

  let descText = '';
  let experience = null;
  $('script[type="application/ld+json"]').each((_, el) => {
    if (descText) return;
    try {
      const parsed = JSON.parse($(el).text() || '{}');
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const jp = items.find((item) => item?.['@type'] === 'JobPosting');
      if (jp) {
        if (jp.description) {
          descText = cleanText(cheerio.load(String(jp.description))('body').text());
        }
        if (jp.experienceRequirements) {
          const raw =
            typeof jp.experienceRequirements === 'string'
              ? jp.experienceRequirements
              : JSON.stringify(jp.experienceRequirements);
          experience = extractExperienceFromText(raw);
        }
      }
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  });

  if (!experience && descText) experience = extractExperienceFromText(descText);
  return {
    summary: buildShortSummary(descText),
    experience,
    applicantsCount: job.applicantsCount ?? extractApplicantsCount(descText),
    educationFit: checkEducationFit(descText),
    fullText: descText,
  };
}

async function fetchLinkedInDetails(job) {
  const detailUrl = `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${encodeURIComponent(job.external_id)}`;
  const res = await fetch(detailUrl, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) {
    return {
      summary: job.summary || null,
      experience: job.experience || null,
      applicantsCount: job.applicantsCount ?? null,
      educationFit: { ok: true, reason: null },
      fullText: job.snippet || '',
    };
  }

  const html = await res.text();
  const $ = cheerio.load(html);
  const descEl = $('.show-more-less-html__markup').first().clone();
  descEl.find('br, li, p').after(' ');
  const descText = cleanText(descEl.text());
  const appsText = cleanText($('.num-applicants__caption, .topcard__flavor--metadata').text());

  return {
    summary: buildShortSummary(descText),
    experience: extractExperienceFromText(descText),
    applicantsCount: job.applicantsCount ?? extractApplicantsCount(appsText),
    educationFit: checkEducationFit(descText),
    fullText: descText,
  };
}

export async function enrichJobDetails(job) {
  try {
    if (job.portal === 'linkedin') return await fetchLinkedInDetails(job);
    if (job.portal === 'computrabajo') return await fetchComputrabajoDetails(job);
    if (job.portal === 'elempleo') return await fetchElempleoDetails(job);
    if (job.portal === 'magneto') return await fetchMagnetoDetails(job);

    const raw = job.fullText || job.snippet || job.summary || '';
    return {
      summary: job.summary || buildShortSummary(raw),
      experience: job.experience || extractExperienceFromText(raw),
      applicantsCount: job.applicantsCount ?? null,
      educationFit: checkEducationFit(raw),
      fullText: raw,
    };
  } catch {
    return {
      summary: job.summary || null,
      experience: job.experience || null,
      applicantsCount: job.applicantsCount ?? null,
      educationFit: { ok: true, reason: null },
      fullText: job.snippet || '',
    };
  }
}
