import { config, profile } from './config.js';

/**
 * Optionally enriches top job matches with a concise 1-2 line compatibility note
 * using the free Gemini API when GEMINI_API_KEY is configured.
 * Silently skips if GEMINI_API_KEY is empty or if the API is unreachable.
 */
export async function annotateJobsWithAI(jobs, maxJobs = 8) {
  if (!config.geminiApiKey || !Array.isArray(jobs) || jobs.length === 0) {
    return jobs;
  }

  const subset = jobs.slice(0, maxJobs);
  const prompt = [
    'Eres un asesor de carrera conciso. Evalúa brevemente cada vacante frente a este perfil:',
    `PERFIL: ${profile.summary}`,
    '',
    'Responde SOLO un JSON válido (array de objetos) con exactamente estos campos por vacante:',
    '[{"id": <id>, "note": "<máx 140 caracteres en español: por qué encaja o precaución clave>"}]',
    '',
    'VACANTES:',
    ...subset.map((j) =>
      JSON.stringify({
        id: j.id,
        title: j.title,
        company: j.company,
        location: j.location,
        modality: j.modality,
        experience: j.experience,
        track: j.trackLabel,
        summary: (j.summary || j.snippet || '').slice(0, 260),
      }),
    ),
  ].join('\n');

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) return jobs;
    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed)) return jobs;

    const notesById = new Map();
    for (const item of parsed) {
      if (item && item.id !== undefined && item.note) {
        notesById.set(String(item.id), String(item.note).trim().slice(0, 180));
      }
    }

    for (const job of subset) {
      const note = notesById.get(String(job.id));
      if (note) job.aiNote = note;
    }
  } catch {
    // Non-fatal: deterministic scoring still notifies cleanly
  }

  return jobs;
}
