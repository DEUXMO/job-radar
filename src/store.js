import fs from 'node:fs';
import path from 'node:path';
import { STATE_PATH } from './config.js';

const CLOSED_APP_WORDS = ['vencid', 'finaliz', 'cerrad', 'descart', 'rechaz', 'cancel'];

function createEmptyState() {
  return {
    version: 1,
    nextJobId: 1,
    nextAppId: 1,
    nextRunId: 1,
    jobs: [],
    applications: [],
    runs: [],
    kv: {},
  };
}

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Lightweight atomic JSON store designed to work identically in GitHub Actions
 * (git-friendly state file) and in local PC bot mode without native DB binaries.
 */
export class JsonStore {
  constructor(filePath = STATE_PATH) {
    this.filePath = filePath;
    this.state = null;
  }

  load() {
    if (this.state) return this.state;
    if (fs.existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        this.state = {
          ...createEmptyState(),
          ...parsed,
          jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
          applications: Array.isArray(parsed.applications) ? parsed.applications : [],
          runs: Array.isArray(parsed.runs) ? parsed.runs : [],
          kv: parsed.kv && typeof parsed.kv === 'object' ? parsed.kv : {},
        };
        return this.state;
      } catch {
        this.state = createEmptyState();
        return this.state;
      }
    }
    this.state = createEmptyState();
    return this.state;
  }

  save() {
    const state = this.load();
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  pruneOldRecords({ maxJobAgeDays = 45, maxRuns = 60 } = {}) {
    const state = this.load();
    const cutoff = Date.now() - maxJobAgeDays * 24 * 3600 * 1000;
    const beforeJobs = state.jobs.length;

    state.jobs = state.jobs.filter((job) => {
      if (job.status === 'applied' || job.status === 'already_applied') return true;
      const ts = Date.parse(job.updatedAt || job.createdAt || '');
      return !Number.isFinite(ts) || ts >= cutoff;
    });

    if (state.runs.length > maxRuns) {
      state.runs = state.runs.slice(-maxRuns);
    }

    const removed = beforeJobs - state.jobs.length;
    if (removed > 0) this.save();
    return removed;
  }

  getJobById(id) {
    const state = this.load();
    return state.jobs.find((j) => j.id === Number(id)) || null;
  }

  getJobByExternalId(portal, externalId) {
    const state = this.load();
    const keyExt = String(externalId);
    return state.jobs.find((j) => j.portal === portal && j.external_id === keyExt) || null;
  }

  upsertJob(job) {
    const state = this.load();
    const existing = this.getJobByExternalId(job.portal, job.external_id);
    if (existing) {
      return { inserted: false, id: existing.id, job: existing };
    }

    const now = new Date().toISOString();
    const record = {
      id: state.nextJobId++,
      portal: job.portal,
      external_id: String(job.external_id),
      title: job.title,
      company: job.company || 'Empresa confidencial',
      location: job.location || 'Sin ubicación',
      modality: job.modality || 'Por definir',
      salary: job.salary || '',
      publishedText: job.publishedText || '',
      ageHours: job.ageHours ?? null,
      applicantsCount: job.applicantsCount ?? null,
      experience: job.experience || null,
      summary: job.summary || null,
      aiNote: job.aiNote || null,
      url: job.url,
      score: Number(job.score || 0),
      trackId: job.trackId || null,
      trackLabel: job.trackLabel || null,
      trackEmoji: job.trackEmoji || '💼',
      cvHint: job.cvHint || null,
      languageNote: job.languageNote || null,
      matchedKeywords: Array.isArray(job.matchedKeywords) ? job.matchedKeywords : [],
      status: job.status || 'new',
      note: job.note || null,
      telegramMessageId: null,
      createdAt: now,
      updatedAt: now,
    };

    state.jobs.push(record);
    this.save();
    return { inserted: true, id: record.id, job: record };
  }

  updateJobStatus(id, status, extra = {}) {
    const job = this.getJobById(id);
    if (!job) return null;
    job.status = status;
    if (extra.note !== undefined) job.note = extra.note;
    if (extra.telegramMessageId !== undefined) job.telegramMessageId = extra.telegramMessageId;
    if (extra.aiNote !== undefined) job.aiNote = extra.aiNote;
    job.updatedAt = new Date().toISOString();
    this.save();
    return job;
  }

  getPendingJobs(limit = 15) {
    const state = this.load();
    return state.jobs
      .filter((j) => j.status === 'new' || j.status === 'notified')
      .sort((a, b) => b.score - a.score || b.id - a.id)
      .slice(0, Number(limit));
  }

  recordRun({ startedAt, finishedAt, totalScanned, newSaved, notified, warnings }) {
    const state = this.load();
    const run = {
      id: state.nextRunId++,
      startedAt,
      finishedAt: finishedAt || new Date().toISOString(),
      totalScanned: Number(totalScanned || 0),
      newSaved: Number(newSaved || 0),
      notified: Number(notified || 0),
      warnings: Array.isArray(warnings) ? warnings : warnings ? [String(warnings)] : [],
    };
    state.runs.push(run);
    this.save();
    return run;
  }

  getLastRunAt() {
    const state = this.load();
    const last = state.runs[state.runs.length - 1];
    if (!last) return null;
    const ts = Date.parse(last.finishedAt || last.startedAt);
    return Number.isFinite(ts) ? ts : null;
  }

  getStats() {
    const state = this.load();
    const byStatus = {};
    const byTrack = {};
    for (const j of state.jobs) {
      byStatus[j.status] = (byStatus[j.status] || 0) + 1;
      if (j.trackLabel) {
        byTrack[j.trackLabel] = (byTrack[j.trackLabel] || 0) + 1;
      }
    }
    return {
      total: state.jobs.length,
      byStatus,
      byTrack,
      lastRun: state.runs[state.runs.length - 1] || null,
    };
  }

  getKv(key) {
    const state = this.load();
    return Object.prototype.hasOwnProperty.call(state.kv, key) ? state.kv[key] : null;
  }

  setKv(key, value) {
    const state = this.load();
    state.kv[key] = String(value);
    this.save();
  }

  upsertApplication(app) {
    const state = this.load();
    const portal = String(app.portal || '').trim();
    const externalId = String(app.externalId || app.external_id || '').trim();
    if (!portal || !externalId || !app.title) {
      return { isNew: false, statusChanged: false, previousStatus: null, record: null };
    }

    const portalStatus = String(app.portalStatus || 'Postulado').trim();
    const isActive = app.isActive === undefined ? true : Boolean(app.isActive);
    const now = new Date().toISOString();

    const existing = state.applications.find(
      (a) => a.portal === portal && a.externalId === externalId,
    );

    if (!existing) {
      const record = {
        id: state.nextAppId++,
        portal,
        externalId,
        title: String(app.title).trim(),
        company: app.company || 'Empresa confidencial',
        location: app.location || '',
        url: app.url || '',
        source: app.source || 'manual',
        portalStatus,
        previousStatus: null,
        appliedText: app.appliedText || 'Hoy',
        extraInfo: app.extraInfo || '',
        isActive,
        jobId: app.jobId ?? null,
        createdAt: now,
        updatedAt: now,
      };
      state.applications.push(record);
      this.save();
      return { isNew: true, statusChanged: false, previousStatus: null, record };
    }

    const prevStatus = existing.portalStatus;
    const statusChanged =
      normText(prevStatus) !== normText(portalStatus) && Boolean(portalStatus);

    if (statusChanged) {
      existing.previousStatus = prevStatus;
      existing.portalStatus = portalStatus;
      existing.updatedAt = now;
    }
    if (app.company) existing.company = app.company;
    if (app.location) existing.location = app.location;
    if (app.url) existing.url = app.url;
    if (app.extraInfo) existing.extraInfo = app.extraInfo;
    existing.isActive = isActive;

    this.save();
    return { isNew: false, statusChanged, previousStatus: prevStatus, record: existing };
  }

  listApplications({ activeOnly = false, limit = 40 } = {}) {
    const state = this.load();
    return state.applications
      .filter((a) => (!activeOnly ? true : a.isActive))
      .sort((a, b) => Number(b.isActive) - Number(a.isActive) || b.id - a.id)
      .slice(0, Number(limit));
  }

  countApplications() {
    const state = this.load();
    const active = state.applications.filter((a) => a.isActive).length;
    return { total: state.applications.length, active };
  }

  updateApplicationStatus(id, newStatus) {
    const state = this.load();
    const app = state.applications.find((a) => a.id === Number(id));
    if (!app) return null;
    const clean = String(newStatus || '').trim();
    if (!clean) return app;
    const lower = normText(clean);
    app.previousStatus = app.portalStatus;
    app.portalStatus = clean;
    app.isActive = !CLOSED_APP_WORDS.some((w) => lower.includes(w));
    app.updatedAt = new Date().toISOString();
    this.save();
    return app;
  }
}

export const defaultStore = new JsonStore();
