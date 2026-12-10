import { config } from '../config.js';
import { buildShortSummary, cleanText, extractExperienceFromText } from '../details.js';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'es-CO,es;q=0.9',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function formatCopSalary(raw) {
  const num = Number(String(raw || '').replace(/[^\d.]/g, ''));
  if (!Number.isFinite(num) || num <= 0) return '';
  return `$ ${Math.round(num).toLocaleString('es-CO')} COP`;
}

function formatAgeLabel(ageHours) {
  if (ageHours === null) return 'Reciente';
  if (ageHours < 1) return `Hace ${Math.max(1, Math.round(ageHours * 60))} min`;
  if (ageHours < 24) {
    const h = Math.round(ageHours);
    return `Hace ${h} ${h === 1 ? 'hora' : 'horas'}`;
  }
  const d = Math.round(ageHours / 24);
  return `Hace ${d} ${d === 1 ? 'día' : 'días'}`;
}

function computeAgeHours(fechaStr) {
  if (!fechaStr) return null;
  const iso = `${String(fechaStr).trim().replace(' ', 'T').replace(/\.\d+$/, '')}-05:00`;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.round(((Date.now() - ts) / (3600 * 1000)) * 10) / 10);
}

export async function scrapeMitrabajo() {
  const apiUrl = 'https://api.mitrabajo.co/portal_vacancy/get_all';
  const jobs = [];
  const warnings = [];
  const seenIds = new Set();
  const maxAgeHours = config.maxAgeDays * 24;

  for (let page = 1; page <= 5; page++) {
    const url = `${apiUrl}?page=${page}&per_page=100&activa=true`;
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) {
        warnings.push(`MiTrabajo.co HTTP ${res.status} en página ${page}`);
        break;
      }

      const json = await res.json();
      const items = json?.response?.items || [];
      if (items.length === 0) break;

      let reachedOldest = false;
      for (const item of items) {
        const externalId = String(item.id || '').trim();
        const title = cleanText(item.titulo_vacante || item.nombre_cargo_contractual);
        if (!externalId || !title || seenIds.has(externalId)) continue;

        const ageHours = computeAgeHours(item.fecha_creacion);
        if (ageHours !== null && ageHours > maxAgeHours) {
          reachedOldest = true;
          continue;
        }

        const descRaw = [item.funcion_principal, item.requisitos].filter(Boolean).join(' ');
        const lower = `${title} ${descRaw}`.toLowerCase();
        const modality = lower.includes('remoto')
          ? 'Remoto'
          : lower.includes('híbrido') || lower.includes('hibrido')
            ? 'Híbrido'
            : 'Presencial / por definir';

        seenIds.add(externalId);
        jobs.push({
          portal: 'mitrabajo',
          external_id: externalId,
          title,
          company: cleanText(item.nombre_cliente) || 'Empresa en MiTrabajo.co',
          location: cleanText(item.ciudad) || 'Colombia',
          modality,
          salary: formatCopSalary(item.salario),
          publishedText: formatAgeLabel(ageHours),
          ageHours,
          summary: buildShortSummary(item.funcion_principal || item.requisitos || ''),
          experience: item.sin_experiencia ? 'Sin experiencia' : extractExperienceFromText(descRaw),
          applicantsCount: null,
          url: `https://mitrabajo.co/vacancy/${externalId}`,
          snippet: descRaw.slice(0, 500),
          fullText: descRaw,
        });
      }

      if (reachedOldest) break;
      await sleep(250);
    } catch (err) {
      warnings.push(`MiTrabajo.co error (página ${page}): ${err.message}`);
      break;
    }
  }

  return { jobs, warnings };
}
