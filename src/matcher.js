import { config, profile as defaultProfile } from './config.js';
import { extractApplicantsCount, normalizeText } from './details.js';

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasKeyword(normalizedText, keyword) {
  const normKw = normalizeText(keyword);
  if (!normKw) return false;
  const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(normKw)}(?:$|[^a-z0-9])`, 'i');
  return pattern.test(normalizedText);
}

const SPANISH_MONTHS = {
  enero: 0,
  febrero: 1,
  marzo: 2,
  abril: 3,
  mayo: 4,
  junio: 5,
  julio: 6,
  agosto: 7,
  septiembre: 8,
  setiembre: 8,
  octubre: 9,
  noviembre: 10,
  diciembre: 11,
};

export function parsePublishedAgeHours(publishedText, now = new Date()) {
  const norm = normalizeText(publishedText);
  if (!norm) return null;

  if (
    norm.includes('recien') ||
    norm.includes('hoy') ||
    norm.includes('just posted') ||
    norm.includes('today') ||
    norm.includes('hace un momento')
  ) {
    return 0.5;
  }

  let m = norm.match(/(?:hace\s+)?(\d+)\s*(?:min|minuto|minutos|minute|minutes)/);
  if (m) return Math.max(0.1, Number.parseInt(m[1], 10) / 60);

  m = norm.match(/(?:hace\s+)?(\d+)\s*(?:hora|horas|hour|hours|hr|hrs)/);
  if (m) return Number.parseInt(m[1], 10);

  if (norm === 'ayer' || norm.includes('ayer') || norm.includes('yesterday')) {
    return 24;
  }

  m = norm.match(/(?:hace\s+)?(\d+)\s*(?:dia|dias|day|days)/);
  if (m) return Number.parseInt(m[1], 10) * 24;

  m = norm.match(/(?:hace\s+)?(\d+)\s*(?:semana|semanas|week|weeks)/);
  if (m) return Number.parseInt(m[1], 10) * 7 * 24;

  m = norm.match(/(?:hace\s+)?(\d+)\s*(?:mes|meses|month|months)/);
  if (m) return Number.parseInt(m[1], 10) * 30 * 24;

  m = norm.match(/(\d{1,2})\s+de\s+([a-z]+)/);
  if (m && Object.prototype.hasOwnProperty.call(SPANISH_MONTHS, m[2])) {
    const day = Number.parseInt(m[1], 10);
    const month = SPANISH_MONTHS[m[2]];
    let year = now.getFullYear();
    let date = new Date(year, month, day, 12, 0, 0);
    if (date.getTime() - now.getTime() > 24 * 3600 * 1000) {
      year -= 1;
      date = new Date(year, month, day, 12, 0, 0);
    }
    return Math.round(Math.max(0, (now.getTime() - date.getTime()) / (3600 * 1000)) * 10) / 10;
  }

  const parsedIso = Date.parse(publishedText);
  if (Number.isFinite(parsedIso)) {
    return Math.round(Math.max(0, (now.getTime() - parsedIso) / (3600 * 1000)) * 10) / 10;
  }

  return null;
}

const RESTRICTED_GEO_ONLY_PATTERNS = [
  /\bus\s+only\b/,
  /\busa\s+only\b/,
  /\bunited states only\b/,
  /\bonly in the us\b/,
  /\bus work authorization\b/,
  /\bmust be located in the us\b/,
  /\beu\s+only\b/,
  /\beurope only\b/,
  /\buk\s+only\b/,
  /\bcanada only\b/,
  /\bemea only\b/,
  /\bapac only\b/,
  /\bphilippines only\b/,
  /\bindia only\b/,
  /\bbrazil only\b/,
  /\bmexico only\b/,
  /\bchile only\b/,
  /\bargentina only\b/,
  /\bspanish? work permit\b/,
];

const RESTRICTED_NON_COLOMBIA_COUNTRIES = [
  'united states',
  'usa',
  'canada',
  'united kingdom',
  'uk',
  'germany',
  'france',
  'spain',
  'espana',
  'poland',
  'india',
  'australia',
  'singapore',
  'japan',
  'netherlands',
  'ireland',
  'portugal',
  'italy',
  'switzerland',
  'sweden',
  'austria',
  'belgium',
  'philippines',
  'brazil',
  'brasil',
  'mexico',
  'argentina',
  'chile',
  'peru',
  'uruguay',
  'ecuador',
  'california',
  'texas',
  'florida',
  'new york',
  'illinois',
  'massachusetts',
  'virginia',
  'colorado',
  'georgia',
  'ohio',
  'pennsylvania',
  'michigan',
  'arizona',
  'oregon',
  'utah',
  'minnesota',
  'north carolina',
  'new jersey',
];

const ELIGIBLE_REMOTE_MARKERS = [
  'worldwide',
  'anywhere',
  'global',
  'latam',
  'latin america',
  'america latina',
  'americas',
  'south america',
  'sudamerica',
  'colombia',
  'remoto',
  'remote',
];

const COLOMBIA_PORTALS = new Set([
  'computrabajo',
  'elempleo',
  'magneto',
  'mitrabajo',
  'talent',
  'linkedin',
]);

export function validateLocationEligibility(job, profile = defaultProfile) {
  const locNorm = normalizeText(job.location);
  const modNorm = normalizeText(job.modality);
  const titleNorm = normalizeText(job.title);
  const snippetNorm = normalizeText(job.snippet || '');
  const combinedGeo = `${locNorm} ${modNorm}`;

  // Colombia portals are always eligible (user is open to remote/hybrid/presencial + relocation in Colombia)
  if (COLOMBIA_PORTALS.has(job.portal)) {
    return { ok: true, isPreferredCity: isPreferredCity(locNorm, profile) };
  }

  // Explicitly restricted to US/EU/other single country
  if (
    RESTRICTED_GEO_ONLY_PATTERNS.some((rx) => rx.test(combinedGeo) || rx.test(titleNorm)) ||
    RESTRICTED_GEO_ONLY_PATTERNS.some((rx) => rx.test(snippetNorm.slice(0, 400)))
  ) {
    if (!combinedGeo.includes('colombia') && !combinedGeo.includes('latam')) {
      return { ok: false, reason: `Restringida geográficamente (${job.location || 'fuera de CO/LATAM'})` };
    }
  }

  // If Colombia or LATAM / Worldwide is explicitly mentioned -> eligible
  if (
    locNorm.includes('colombia') ||
    locNorm.includes('cartagena') ||
    locNorm.includes('bogota') ||
    locNorm.includes('medellin') ||
    locNorm.includes('barranquilla') ||
    locNorm.includes('cali') ||
    locNorm.includes('latam') ||
    locNorm.includes('latin america') ||
    locNorm.includes('america latina') ||
    locNorm.includes('south america') ||
    locNorm.includes('americas') ||
    locNorm.includes('worldwide') ||
    locNorm.includes('anywhere') ||
    locNorm.includes('global')
  ) {
    return { ok: true, isPreferredCity: isPreferredCity(locNorm, profile) };
  }

  // If location lists specific foreign countries without Colombia/LATAM/Worldwide -> reject
  const foreignCountry = RESTRICTED_NON_COLOMBIA_COUNTRIES.find((c) => hasKeyword(locNorm, c));
  if (foreignCountry) {
    return { ok: false, reason: `Ubicación fuera de Colombia/LATAM (${job.location})` };
  }

  // Generic "Remote" / "Remoto" without country restrictions
  if (ELIGIBLE_REMOTE_MARKERS.some((m) => combinedGeo.includes(m)) || !locNorm) {
    return { ok: true, isPreferredCity: false };
  }

  return { ok: false, reason: `Ubicación no elegible (${job.location})` };
}

function isPreferredCity(locNorm, profile) {
  const cities = profile.locations?.preferredCities || [];
  return cities.some((c) => locNorm.includes(normalizeText(c)));
}

const ADVANCED_ENGLISH_PATTERNS = [
  /\b(?:english|ingles)\s*(?:level\s*)?(?:c1|c2|native|fluent|avanzado|bilingue|bilingual)\b/,
  /\b(?:fluent|native|advanced|c1|c2)\s+(?:written\s+and\s+spoken\s+)?(?:english|ingles)\b/,
  /\bingles\s+(?:avanzado|fluido|nativo|bilingue)\b/,
];

export function checkLanguageFit(text) {
  const norm = normalizeText(text);
  if (!norm) return { penalty: 0, note: null };
  if (ADVANCED_ENGLISH_PATTERNS.some((rx) => rx.test(norm))) {
    return { penalty: 12, note: 'Pide inglés avanzado/C1 (tu nivel es B1)' };
  }
  return { penalty: 0, note: null };
}

function detectSeniorityReject(titleNorm, seniorityNorm, profile) {
  const rejectList = profile.rejectSeniority || ['senior', 'sr', 'staff', 'principal', 'architect'];
  const cleanTitle = titleNorm.replace(/\bsemi[\s-]*senior\b/g, ' ').replace(/\s+/g, ' ').trim();
  const cleanSen = seniorityNorm.replace(/\bsemi[\s-]*senior\b/g, ' ').replace(/\s+/g, ' ').trim();

  if (cleanSen) {
    const metaMatch = rejectList.find((kw) => hasKeyword(cleanSen, kw));
    if (metaMatch) return `Seniority alto (${seniorityNorm})`;
  }

  const titleMatch = rejectList.find((kw) => hasKeyword(cleanTitle, kw));
  if (titleMatch) return `Rol senior/liderazgo (${titleMatch})`;

  return null;
}

const STRONG_TECH_OVERRIDE = [
  'software',
  'qa',
  'tester',
  'pruebas de software',
  'analista funcional',
  'analista de requerimientos',
  'business analyst',
  'laravel',
  'php',
  'sql',
  'postgresql',
  'ciberseguridad',
  'cybersecurity',
  'soc',
  'backend',
  'fullstack',
  'programador',
];

/**
 * Evaluates a job across all profile tracks, returning the best matching track,
 * tailored CV hint, score, and rejection reason if filtered out.
 */
export function evaluateJob(job, options = {}) {
  const profile = options.profile || defaultProfile;
  const minScore = options.minScore ?? config.minMatchScore;

  const titleNorm = normalizeText(job.title);
  const snippetNorm = normalizeText(job.snippet || job.summary || '');
  const titleAndSnippet = `${titleNorm} ${snippetNorm}`.trim();
  const seniorityNorm = normalizeText(job.seniority || '');

  // 1. Strict noise titles
  const strictNoise = (profile.strictNoiseTitles || []).find((kw) =>
    titleNorm.includes(normalizeText(kw)),
  );
  if (strictNoise) {
    return reject(`Ruido no técnico (${strictNoise})`);
  }

  const hasNoise = (profile.noiseKeywords || []).some((kw) =>
    titleAndSnippet.includes(normalizeText(kw)),
  );
  const hasTechOverride = STRONG_TECH_OVERRIDE.some((kw) => hasKeyword(titleAndSnippet, kw));
  if (hasNoise && !hasTechOverride) {
    return reject('Ruido comercial/industrial/no-TI');
  }

  // 2. Seniority check
  const seniorReject = detectSeniorityReject(titleNorm, seniorityNorm, profile);
  if (seniorReject) {
    return reject(seniorReject);
  }

  // 3. Location / Geo eligibility
  const geo = validateLocationEligibility(job, profile);
  if (!geo.ok) {
    return reject(geo.reason);
  }

  // 4. Publication age
  const ageHours =
    job.ageHours !== undefined && job.ageHours !== null
      ? Number(job.ageHours)
      : parsePublishedAgeHours(job.publishedText);

  if (ageHours !== null && ageHours > config.maxAgeDays * 24) {
    return reject(`Oferta antigua (> ${config.maxAgeDays} días)`);
  }

  // 5. Applicant count
  const applicantsCount =
    job.applicantsCount !== undefined && job.applicantsCount !== null
      ? Number(job.applicantsCount)
      : extractApplicantsCount(`${job.snippet || ''} ${job.publishedText || ''}`);

  // 6. Multi-track scoring: find best track fit
  let bestTrack = null;
  for (const track of profile.tracks || []) {
    let trackScore = 0;
    const matched = [];

    let roleHit = false;
    for (const kw of track.roleKeywords || []) {
      if (hasKeyword(titleNorm, kw)) {
        if (!roleHit) {
          trackScore += 42;
          roleHit = true;
        }
        matched.push(kw);
      } else if (!roleHit && hasKeyword(snippetNorm, kw)) {
        // Role mentioned in snippet gives smaller signal
        trackScore += 18;
        roleHit = true;
        matched.push(kw);
      }
    }

    let skillPoints = 0;
    for (const kw of track.skillKeywords || []) {
      if (hasKeyword(titleAndSnippet, kw)) {
        matched.push(kw);
        if (skillPoints < 55) {
          skillPoints += 11;
        }
      }
    }
    trackScore += skillPoints;

    if (roleHit && trackScore > 0) {
      trackScore += Number(track.priorityBonus || 0);
    }

    if (!bestTrack || trackScore > bestTrack.score) {
      bestTrack = {
        track,
        roleHit,
        score: trackScore,
        matchedKeywords: [...new Set(matched)],
      };
    }
  }

  if (!bestTrack || bestTrack.score === 0) {
    return reject('Sin coincidencia con carriles del perfil');
  }

  let score = bestTrack.score;
  const matchedKeywords = [...bestTrack.matchedKeywords];

  // Junior / Mid affinity adjustments
  if (/\b(junior|jr|trainee|practicante|tecnologo|sin experiencia)\b/.test(titleAndSnippet)) {
    score += 8;
  }
  if (/\b(semi[\s-]*senior|ssr|mid[\s-]*level)\b/.test(`${titleNorm} ${seniorityNorm}`)) {
    score += 2;
  }

  // Language check (B1 English -> warn & mild penalty if C1/Fluent/Native required)
  const lang = checkLanguageFit(titleAndSnippet);
  score -= lang.penalty;

  // Freshness & competition bonuses (only when core relevance is decent)
  if (score >= minScore) {
    if (ageHours !== null) {
      if (ageHours < config.preferUnderHours) {
        score += 20;
        matchedKeywords.push('<24h');
      } else if (ageHours <= 48) {
        score += 8;
      }
    }
    if (applicantsCount !== null) {
      if (applicantsCount <= config.maxApplicants) {
        score += 15;
        matchedKeywords.push(`≤${config.maxApplicants}-post`);
      } else if (applicantsCount > 60) {
        score -= 15;
      }
    }
    if (geo.isPreferredCity) {
      score += 5;
    }
  }

  if (score < minScore) {
    return {
      accepted: false,
      score,
      matchedKeywords: [...new Set(matchedKeywords)],
      ageHours,
      applicantsCount,
      rejectReason: `Puntaje bajo (${score} < ${minScore})`,
    };
  }

  return {
    accepted: true,
    score,
    trackId: bestTrack.track.id,
    trackLabel: bestTrack.track.label,
    trackEmoji: bestTrack.track.emoji || '💼',
    cvHint: bestTrack.track.cvHint || null,
    languageNote: lang.note,
    matchedKeywords: [...new Set(matchedKeywords)],
    ageHours,
    applicantsCount,
    rejectReason: null,
  };
}

function reject(reason) {
  return {
    accepted: false,
    score: 0,
    matchedKeywords: [],
    ageHours: null,
    applicantsCount: null,
    rejectReason: reason,
  };
}
