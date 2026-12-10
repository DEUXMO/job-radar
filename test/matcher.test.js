import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildShortSummary,
  checkEducationFit,
  extractExperienceFromText,
  parseExperienceYears,
} from '../src/details.js';
import { evaluateJob, parsePublishedAgeHours, validateLocationEligibility } from '../src/matcher.js';

test('asigna correctamente los 4 carriles del perfil y sugiere la versión de CV', () => {
  const ba = evaluateJob({
    portal: 'computrabajo',
    title: 'Analista Funcional y de Requerimientos',
    location: 'Bogotá, D.C.',
    modality: 'Híbrido',
    publishedText: 'Hace 3 horas',
    snippet: 'Levantamiento de requerimientos, UML, historias de usuario, Scrum, SQL PostgreSQL.',
  });
  assert.equal(ba.accepted, true);
  assert.equal(ba.trackId, 'functional_ba');
  assert.equal(ba.cvHint, 'CV Analista de Requerimientos / Funcional');

  const qa = evaluateJob({
    portal: 'getonbrd',
    title: 'Analista QA Funcional',
    location: 'Colombia, Remote',
    modality: 'Remoto',
    publishedText: 'Hace 5 horas',
    snippet: 'Pruebas funcionales, matriz de pruebas, UAT, E2E, SQL, ClickUp y Jira.',
  });
  assert.equal(qa.accepted, true);
  assert.equal(qa.trackId, 'qa');
  assert.equal(qa.cvHint, 'CV Analista Funcional & QA');

  const dev = evaluateJob({
    portal: 'elempleo',
    title: 'Desarrollador Backend PHP / Laravel',
    location: 'Cartagena',
    modality: 'Remoto',
    publishedText: 'Hace 6 horas',
    snippet: 'PHP, Laravel 12, Livewire, PostgreSQL, GitLab, Linux.',
  });
  assert.equal(dev.accepted, true);
  assert.equal(dev.trackId, 'dev');
  assert.equal(dev.cvHint, 'CV Desarrollador de Software');

  const sec = evaluateJob({
    portal: 'computrabajo',
    title: 'Analista de Ciberseguridad Junior',
    location: 'Medellín',
    modality: 'Híbrido',
    publishedText: 'Hace 2 horas',
    snippet: 'Monitoreo SOC, análisis de vulnerabilidades, redes Cisco, Linux.',
  });
  assert.equal(sec.accepted, true);
  assert.equal(sec.trackId, 'cybersecurity');
  assert.equal(sec.cvHint, 'CV Ciberseguridad');
});

test('descarta ruido industrial, de alimentos, comercial y seguridad física', () => {
  const foodQa = evaluateJob({
    portal: 'computrabajo',
    title: 'Analista de Calidad de Alimentos',
    location: 'Cartagena',
    publishedText: 'Hace 2 horas',
    snippet: 'Control de calidad en planta de producción, BPM, inocuidad.',
  });
  assert.equal(foodQa.accepted, false);

  const physSec = evaluateJob({
    portal: 'computrabajo',
    title: 'Analista de Seguridad Física',
    location: 'Bogotá',
    publishedText: 'Hace 1 hora',
    snippet: 'Monitoreo CCTV y control de acceso.',
  });
  assert.equal(physSec.accepted, false);

  const bdr = evaluateJob({
    portal: 'remotive',
    title: 'Business Development Representative',
    location: 'Worldwide',
    publishedText: 'Today',
    snippet: 'Outbound sales calls and CRM pipeline.',
  });
  assert.equal(bdr.accepted, false);

  const channelDev = evaluateJob({
    portal: 'computrabajo',
    title: 'Desarrollador de canal',
    location: 'Bogotá, D.C.',
    publishedText: 'Hace 2 horas',
    snippet: 'Gestión comercial de distribuidores y canal retail.',
  });
  assert.equal(channelDev.accepted, false);

  const isoAux = evaluateJob({
    portal: 'computrabajo',
    title: 'Auxiliar de Sistemas de Gestión y Calidad',
    location: 'Cali',
    publishedText: 'Hace 2 horas',
    snippet: 'Apoyo al sistema de gestión de calidad y auditorías internas.',
  });
  assert.equal(isoAux.accepted, false);

  const genericIndustrialQa = evaluateJob({
    portal: 'computrabajo',
    title: 'Analista de calidad Itagüí',
    location: 'Itagüí, Antioquia',
    publishedText: 'Hace 3 horas',
    snippet: 'Inspección de producto terminado en planta.',
  });
  assert.equal(genericIndustrialQa.accepted, false);
});

test('rechaza roles Senior/Lead/Architect pero acepta Semi Senior', () => {
  const senior = evaluateJob({
    portal: 'getonbrd',
    title: 'Senior QA Engineer',
    location: 'LATAM',
    modality: 'Remoto',
    publishedText: 'Hace 4 horas',
    snippet: 'Playwright, SQL, Scrum.',
  });
  assert.equal(senior.accepted, false);

  const seniorMeta = evaluateJob({
    portal: 'getonbrd',
    title: 'QA Analyst',
    seniority: 'Senior',
    location: 'LATAM',
    modality: 'Remoto',
    publishedText: 'Hace 4 horas',
    snippet: 'Functional testing, SQL.',
  });
  assert.equal(seniorMeta.accepted, false);

  const semiSenior = evaluateJob({
    portal: 'getonbrd',
    title: 'Analista Funcional Semi Senior',
    seniority: 'Semi Senior',
    location: 'Colombia, Remote',
    modality: 'Remoto',
    publishedText: 'Hace 4 horas',
    snippet: 'Historias de usuario, UML, Scrum, SQL.',
  });
  assert.equal(semiSenior.accepted, true);
});

test('filtra correctamente elegibilidad geográfica (Colombia + LATAM + Worldwide vs US/EU only)', () => {
  assert.equal(
    validateLocationEligibility({
      portal: 'remotive',
      title: 'QA Analyst',
      location: 'USA Only',
      modality: 'Remoto',
    }).ok,
    false,
  );
  assert.equal(
    validateLocationEligibility({
      portal: 'himalayas',
      title: 'Business Analyst',
      location: 'United States',
      modality: 'Remoto',
    }).ok,
    false,
  );
  assert.equal(
    validateLocationEligibility({
      portal: 'remotive',
      title: 'QA Analyst',
      location: 'Worldwide',
      modality: 'Remoto',
    }).ok,
    true,
  );
  assert.equal(
    validateLocationEligibility({
      portal: 'jobicy',
      title: 'Laravel Developer',
      location: 'LATAM',
      modality: 'Remoto',
    }).ok,
    true,
  );
});

test('checkEducationFit evita falsos positivos cuando una vacante TI menciona finanzas/marketing', () => {
  assert.equal(
    checkEducationFit(
      'Buscamos Analista Funcional para nuestra plataforma de finanzas y equipo de marketing digital. Experiencia en SQL y Scrum.',
    ).ok,
    true,
  );
  assert.equal(
    checkEducationFit('Requisito: Profesional en Ingeniería Química o Microbiología.').ok,
    false,
  );
  assert.equal(
    checkEducationFit('Profesional en Ingeniería de Sistemas o Administración de Empresas.').ok,
    true,
  );
});

test('marca advertencia de idioma cuando exige inglés C1/Fluido (perfil B1)', () => {
  const res = evaluateJob({
    portal: 'remotive',
    title: 'IT Business Analyst',
    location: 'LATAM',
    modality: 'Remoto',
    publishedText: 'Today',
    snippet: 'Requirements gathering, UML, SQL, Scrum. Fluent English C1 required.',
  });
  assert.equal(res.accepted, true);
  assert.ok(res.languageNote && res.languageNote.includes('B1'));
});

import { pickDiverseTopJobs } from '../src/scrapers/index.js';

test('helpers de experiencia, antigüedad y resumen funcionan con precisión', () => {
  assert.equal(parsePublishedAgeHours('Hace 3 horas'), 3);
  assert.equal(parsePublishedAgeHours('Ayer'), 24);
  assert.equal(extractExperienceFromText('Experiencia mínima de 2 años en QA'), '2 años de experiencia');
  assert.equal(extractExperienceFromText('2+ years of QA experience'), '2+ años de experiencia');
  assert.equal(parseExperienceYears('1 a 2 años de experiencia'), 1);
  assert.equal(parseExperienceYears('6 meses de experiencia'), 0.5);
  const sum = buildShortSummary('Descripción del cargo: Buscamos analista funcional. Trabajará con Scrum y PostgreSQL.', 100);
  assert.ok(sum && sum.startsWith('Buscamos analista funcional.'));
});

test('pickDiverseTopJobs reparte las alertas entre portales sin que uno monopolice el envío', () => {
  const jobs = [
    { id: 1, portal: 'computrabajo', score: 100 },
    { id: 2, portal: 'computrabajo', score: 99 },
    { id: 3, portal: 'computrabajo', score: 98 },
    { id: 4, portal: 'computrabajo', score: 97 },
    { id: 5, portal: 'linkedin', score: 95 },
    { id: 6, portal: 'linkedin', score: 90 },
    { id: 7, portal: 'elempleo', score: 88 },
    { id: 8, portal: 'getonbrd', score: 85 },
  ];
  const picked = pickDiverseTopJobs(jobs, 6);
  assert.equal(picked.length, 6);
  const portals = new Set(picked.map((j) => j.portal));
  assert.equal(portals.size, 4);
  assert.equal(picked.filter((j) => j.portal === 'computrabajo').length, 2);
});
