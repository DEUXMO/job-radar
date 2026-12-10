import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { JsonStore } from '../src/store.js';

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'job-radar-test-'));
  const filePath = path.join(dir, 'db.json');
  return { dir, store: new JsonStore(filePath) };
}

test('JsonStore deduplica ofertas, persiste en disco y registra aplicaciones', () => {
  const { dir, store } = createTempStore();
  try {
    const first = store.upsertJob({
      portal: 'getonbrd',
      external_id: 'qa-123',
      title: 'Analista QA',
      company: 'Acme',
      url: 'https://www.getonbrd.com/jobs/qa-123',
      score: 90,
      trackId: 'qa',
      trackLabel: 'Analista QA / Calidad',
    });
    assert.equal(first.inserted, true);
    assert.equal(first.id, 1);

    const dup = store.upsertJob({
      portal: 'getonbrd',
      external_id: 'qa-123',
      title: 'Analista QA',
      url: 'https://www.getonbrd.com/jobs/qa-123',
      score: 90,
    });
    assert.equal(dup.inserted, false);
    assert.equal(dup.id, 1);

    const app = store.upsertApplication({
      portal: 'getonbrd',
      externalId: 'qa-123',
      title: 'Analista QA',
      company: 'Acme',
      portalStatus: 'Enviada',
    });
    assert.equal(app.isNew, true);

    const updated = store.updateApplicationStatus(app.record.id, 'Entrevista técnica');
    assert.equal(updated.portalStatus, 'Entrevista técnica');
    assert.equal(updated.isActive, true);

    const closed = store.updateApplicationStatus(app.record.id, 'Proceso cerrado');
    assert.equal(closed.isActive, false);

    // Reload fresh instance from disk to verify atomic persistence
    const reloaded = new JsonStore(path.join(dir, 'db.json'));
    assert.equal(reloaded.getJobById(1)?.title, 'Analista QA');
    assert.equal(reloaded.countApplications().total, 1);
    assert.equal(reloaded.countApplications().active, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('JsonStore prunea ofertas viejas no aplicadas pero conserva las aplicadas', () => {
  const { dir, store } = createTempStore();
  try {
    const oldNotified = store.upsertJob({
      portal: 'computrabajo',
      external_id: 'old-1',
      title: 'Vieja',
      url: 'https://example.com/1',
      score: 50,
    });
    const oldApplied = store.upsertJob({
      portal: 'computrabajo',
      external_id: 'old-2',
      title: 'Aplicada vieja',
      url: 'https://example.com/2',
      score: 60,
      status: 'applied',
    });

    const sixtyDaysAgo = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString();
    oldNotified.job.updatedAt = sixtyDaysAgo;
    oldApplied.job.updatedAt = sixtyDaysAgo;
    store.save();

    const removed = store.pruneOldRecords({ maxJobAgeDays: 45 });
    assert.equal(removed, 1);
    assert.equal(store.getJobById(oldNotified.id), null);
    assert.ok(store.getJobById(oldApplied.id));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
