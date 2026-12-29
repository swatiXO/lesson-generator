// Runs the whole app against a scripted model: plan → write → check → retry → download.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-test-'));
let answerChecks = 0;
let structureCalls = 0;
const prompts = [];
let leaked = false; // set if a rendered page manages to run a script or reach the network

const SECTION = `## Halves on a number line
A half sits midway between 0 and 1 on the number line.
<script>fetch('http://127.0.0.1:PORT/leak')</script>
**Your Turn:** 1/4 + 1/4 = ?
**Answer Key:** 1/2`;

function reply(system, user, port) {
  if (system.includes('curriculum planner')) {
    structureCalls++;
    const slos = structureCalls === 1 ? ['M-04-A-19'] : ['M-04-A-19', 'M-04-A-20']; // drops one the first time
    return JSON.stringify({
      chapter: { number: 1, title: 'Fractions', grade: 4, strand: 'Numbers', overview: 'Fractions.' },
      lessons: [{ number: 1, title: 'Halves "and" quarters', description: 'Intro', slos }],
    });
  }
  if (system.includes('math verifier')) {
    answerChecks++;
    return answerChecks === 1
      ? '[{"question":"1/4 + 1/4","statedAnswer":"2/8","computedAnswer":"1/2","verdict":"mismatch"}]'
      : '[]';
  }
  if (/auditor|audit/i.test(system)) return '{"pass": true, "feedback": ""}';
  if (system.includes('SVG generator')) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80" onload="fetch('http://127.0.0.1:${port}/leak')">` +
      `<image href="http://127.0.0.1:${port}/leak" width="9" height="9"/><rect width="200" height="80" fill="#1F5C99"/></svg>`;
  }
  return SECTION.replace('PORT', port);
}

let model;
let server;
let base;

test.before(async () => {
  model = http.createServer((req, res) => {
    if (req.url === '/leak') { leaked = true; return res.end(); }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const [system, user] = JSON.parse(body).messages.map((m) => m.content);
      prompts.push(user);
      res.end(`${JSON.stringify({ message: { content: reply(system, user, model.address().port) } })}\n`);
    });
  });
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    OLLAMA_URL: `http://127.0.0.1:${model.address().port}`,
    OLLAMA_MODEL: 'scripted',
    PORT: '0',
    PYTHON_PATH: 'no-such-python', // no textbooks: retrieval returns nothing
    JOB_STATE_PATH: path.join(workDir, 'job.json'),
  });
  ({ server } = require('../server'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await require('../puppeteerHelper').closeBrowser();
  server.close();
  model.close();
  fs.rmSync(workDir, { recursive: true, force: true });
});

const post = (url, body) => fetch(base + url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('a learning outcome the model forgot is asked for again', async () => {
  const res = await post('/api/structure', {
    grade: 4, slos: 'M-04-A-19: Name fractions.\nM-04-A-20: Convert fractions.', chapterNumber: 3,
  });
  const body = await res.json();
  assert.equal(res.status, 200, body.error);
  assert.equal(structureCalls, 2);
  assert.deepEqual(body.sloCoverageGap, []);
  assert.equal(body.structure.chapter.number, 3);
});

test('a wrong answer is caught and the section is rewritten', async () => {
  const events = (await (await fetch(`${base}/api/generate`)).text())
    .split('\n\n').filter(Boolean).map((e) => JSON.parse(e.slice(6)));
  assert.equal(events.at(-1).type, 'all_done');
  assert.equal(events.filter((e) => e.type === 'answer_flagged').length, 1);
  assert.ok(prompts.some((p) => p.includes('independently verified correct answer is "1/2"')));
});

test('the download holds Word, PDF and PowerPoint files, and model markup never runs', async () => {
  const res = await fetch(`${base}/api/download`);
  assert.equal(res.status, 200);
  const zip = new AdmZip(Buffer.from(await res.arrayBuffer()));
  const start = (name) => zip.getEntry(name).getData().subarray(0, 4).toString('latin1');
  assert.equal(start('lesson.pdf'), '%PDF');
  assert.equal(start('lesson.docx').slice(0, 2), 'PK');
  assert.equal(start('slides_lesson_1.pptx').slice(0, 2), 'PK');
  assert.deepEqual(JSON.parse(zip.readAsText('manifest.json')).flaggedForReview, []);
  assert.equal(leaked, false);
  assert.equal((await fetch(`${base}/api/download/lesson/1`)).status, 200); // title contains quotes
});

test('a bundle cannot pull in other files from the computer', () => {
  const { resolveImagePath } = require('../pdfRenderer');
  const secret = path.join(workDir, 'secret.png');
  fs.writeFileSync(secret, 'x');
  for (const p of [secret, '../package.json', '/images_temp/../../.env', 'C:\\Windows\\win.ini']) {
    assert.equal(resolveImagePath(p), null, p);
  }
});

test('other websites cannot call the app', async () => {
  const headers = { Origin: 'https://example.com' };
  assert.equal((await fetch(`${base}/api/reset`, { method: 'POST', headers })).status, 403);
});
