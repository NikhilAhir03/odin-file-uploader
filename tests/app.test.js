import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import request from 'supertest';

// The tests delete all data first, so they only run against a test database
const databaseName = new URL(process.env.DATABASE_URL ?? 'postgresql://unset/').pathname;
if (!/test/i.test(databaseName)) {
  throw new Error('Set DATABASE_URL to a separate test database whose name contains "test".');
}

// The tests use a temporary uploads folder and never touch Supabase
process.env.SESSION_SECRET ||= 'secret-for-tests-only';
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cubby-test-'));
delete process.env.SUPABASE_URL;

const { default: app, shutdown } = await import('../app.js');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('a small but well-formed png body'),
]);
const MB = 1024 * 1024;

const decode = (html) =>
  html.replaceAll('&#34;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

const listErrors = (html) => [...html.matchAll(/<li>\s*([^<]*?)\s*<\/li>/g)].map((m) => decode(m[1]));

const storedFiles = () =>
  fs.readdirSync(process.env.UPLOAD_DIR, { recursive: true }).filter((name) => /\.\w+$/.test(name));

const binary = (res, callback) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

// Follows a redirect and returns the flash message shown on the next page
async function flashAfter(agent, res) {
  assert.equal(res.status, 302, `expected a redirect, got ${res.status}`);
  const page = await agent.get(res.headers.location.replace(/#.*/, ''));
  const match = page.text.match(/class="flash flash-(\w+)"[^>]*>([^<]*)</);
  return match ? { type: match[1], message: decode(match[2]) } : null;
}

function upload(agent, fields, file) {
  let req = agent.post('/files');
  for (const [name, value] of Object.entries(fields)) req = req.field(name, value);
  if (file) {
    req = req.attach('file', Buffer.from(file.content), { filename: file.name, contentType: file.type });
  }
  return req;
}

async function signUp(agent, username) {
  const res = await agent
    .post('/sign-up')
    .type('form')
    .send({ username, password: 'password123', confirmPassword: 'password123' });
  assert.equal(res.status, 302);
  return res;
}

before(async () => {
  await pool.query('TRUNCATE users, folders, files, share_links RESTART IDENTITY CASCADE');
});

after(async () => {
  await pool.end();
  await shutdown();
  fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
});

describe('guests', () => {
  const guest = request.agent(app);

  it('see the landing page', async () => {
    const res = await guest.get('/');
    assert.equal(res.status, 200);
    assert.match(res.text, /A tidy home for your files/);
  });

  it('are sent to log in from private pages', async () => {
    for (const url of ['/folders/1', '/files/1', '/files/1/download']) {
      const res = await guest.get(url);
      assert.equal(res.status, 302, url);
      assert.equal(res.headers.location, '/log-in', url);
    }
    const res = await upload(guest, {}, { name: 'a.txt', type: 'text/plain', content: 'hi' });
    assert.equal(res.headers.location, '/log-in');
    assert.equal(storedFiles().length, 0);
  });

  it('can post forms without a body without breaking anything', async () => {
    const res = await guest.post('/sign-up');
    assert.equal(res.status, 400);
    assert.equal(listErrors(res.text).length, 2);
  });

  it('get a 404 page for unknown addresses', async () => {
    const res = await guest.get('/nowhere');
    assert.equal(res.status, 404);
    assert.match(res.text, /Page not found/);
  });
});

describe('accounts', () => {
  const guest = request.agent(app);
  const nikhil = request.agent(app);

  it('validates the sign-up form', async () => {
    let res = await guest.post('/sign-up').type('form').send({ username: 'a!', password: 'short', confirmPassword: 'other' });
    assert.equal(res.status, 400);
    assert.equal(listErrors(res.text).length, 3);
    assert.doesNotMatch(res.text, /value="short"/);

    res = await guest.post('/sign-up').type('form').send({ username: 'bad name', password: 'password123', confirmPassword: 'password123' });
    assert.equal(res.status, 400);
    assert.match(listErrors(res.text)[0], /^Username can only use/);
  });

  it('signs up and logs in the new user', async () => {
    const res = await signUp(nikhil, 'nikhil');
    assert.equal(res.headers.location, '/');
    const home = await nikhil.get('/');
    assert.match(home.text, /<h1>My files<\/h1>/);
    assert.match(home.text, /Signed in as <strong>nikhil<\/strong>/);
  });

  it('keeps the session in the database', async () => {
    const { rows } = await pool.query('SELECT data FROM sessions');
    assert.ok(rows.some((row) => /"passport":\{"user":\d+\}/.test(row.data)));
  });

  it('rejects a taken username in any capitalisation', async () => {
    const res = await guest.post('/sign-up').type('form').send({ username: 'NIKHIL', password: 'password123', confirmPassword: 'password123' });
    assert.equal(res.status, 400);
    assert.ok(listErrors(res.text).includes('That username is already taken.'));
  });

  it('sends logged-in users away from the account forms', async () => {
    const res = await nikhil.get('/sign-up');
    assert.equal(res.headers.location, '/');
  });

  it('logs out and back in', async () => {
    await nikhil.post('/log-out');
    let res = await nikhil.get('/');
    assert.match(res.text, /A tidy home for your files/);

    res = await nikhil.post('/log-in').type('form').send({ username: 'nikhil', password: 'wrong-password' });
    assert.equal(res.headers.location, '/log-in');
    res = await nikhil.get('/log-in');
    assert.match(res.text, /Incorrect username or password\./);
    res = await nikhil.get('/log-in');
    assert.doesNotMatch(res.text, /Incorrect username or password\./);

    res = await nikhil.post('/log-in').type('form').send({ username: '', password: '' });
    res = await nikhil.get('/log-in');
    assert.match(res.text, /Enter your username and password\./);

    res = await nikhil.post('/log-in').type('form').send({ username: 'NIKHIL', password: 'password123' });
    assert.equal(res.headers.location, '/');
    res = await nikhil.get('/');
    assert.match(res.text, /Signed in as <strong>nikhil<\/strong>/);
  });
});

describe('folders, files and sharing', () => {
  const owner = request.agent(app);
  const other = request.agent(app);
  const guest = request.agent(app);
  let photosId;
  let workId;
  let pngId;
  let notesId;
  const notes = 'Grocery list\nmilk\neggs\n';

  before(async () => {
    await signUp(owner, 'ada');
    await signUp(other, 'grace');
  });

  it('creates folders', async () => {
    const res = await owner.post('/folders').type('form').send({ name: '  Photos  ' });
    photosId = Number(res.headers.location.match(/^\/folders\/(\d+)$/)[1]);
    assert.deepEqual(await flashAfter(owner, res), { type: 'success', message: 'Created the folder "Photos".' });
  });

  it('rejects bad folder names', async () => {
    let flash = await flashAfter(owner, await owner.post('/folders').type('form').send({ name: 'photos' }));
    assert.deepEqual(flash, { type: 'error', message: 'You already have a folder with that name.' });
    flash = await flashAfter(owner, await owner.post('/folders').type('form').send({ name: '   ' }));
    assert.deepEqual(flash, { type: 'error', message: 'Give the folder a name.' });
    flash = await flashAfter(owner, await owner.post('/folders').type('form').send({ name: 'x'.repeat(61) }));
    assert.deepEqual(flash, { type: 'error', message: 'Folder names can be up to 60 characters.' });
  });

  it('escapes folder names and renames folders', async () => {
    let res = await owner.post('/folders').type('form').send({ name: '<script>alert(1)</script>' });
    workId = Number(res.headers.location.match(/(\d+)$/)[1]);
    res = await owner.get('/');
    assert.match(res.text, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(res.text, /<script>alert/);

    res = await owner.post(`/folders/${workId}/edit`).type('form').send({ name: 'Work' });
    assert.equal(res.headers.location, `/folders/${workId}`);
    res = await owner.post(`/folders/${workId}/edit`).type('form').send({ name: 'PHOTOS' });
    assert.equal(res.status, 400);
    assert.ok(listErrors(res.text).includes('You already have a folder with that name.'));
    res = await owner.post(`/folders/${workId}/edit`).type('form').send({ name: 'WORK' });
    assert.equal(res.status, 302, 'changing only the capital letters is allowed');
    res = await owner.get(`/folders/${workId}/edit`);
    assert.match(res.text, /value="WORK"/);
  });

  it('answers 404 for missing folders', async () => {
    assert.equal((await owner.get('/folders/999999')).status, 404);
    assert.equal((await owner.get('/folders/abc')).status, 404);
    assert.equal((await owner.get('/folders/99999999999')).status, 404);
  });

  it('uploads a file into a folder', async () => {
    const res = await upload(owner, { folderId: String(photosId) }, { name: 'beach.png', type: 'image/png', content: PNG });
    assert.equal(res.headers.location, `/folders/${photosId}`);
    assert.deepEqual(await flashAfter(owner, res), { type: 'success', message: 'Uploaded "beach.png".' });
    const page = await owner.get(`/folders/${photosId}`);
    pngId = Number(page.text.match(/href="\/files\/(\d+)">beach\.png</)[1]);
    assert.match(page.text, new RegExp(`${PNG.length} bytes`));
  });

  it('uploads a file with an accented name outside any folder', async () => {
    const res = await upload(owner, { folderId: '' }, { name: 'r\u00e9sum\u00e9 notes.txt', type: 'text/plain', content: notes });
    assert.equal(res.headers.location, '/');
    assert.deepEqual(await flashAfter(owner, res), { type: 'success', message: 'Uploaded "r\u00e9sum\u00e9 notes.txt".' });
    const home = await owner.get('/');
    notesId = Number(home.text.match(/href="\/files\/(\d+)">r\u00e9sum\u00e9 notes\.txt</)[1]);
    assert.equal(storedFiles().length, 2);
  });

  it('enforces the 10 MB limit', async () => {
    let flash = await flashAfter(owner, await upload(owner, {}, { name: 'big.txt', type: 'text/plain', content: Buffer.alloc(10 * MB + 1, 97) }));
    assert.deepEqual(flash, { type: 'error', message: 'That file is too big. Files can be up to 10 MB.' });
    flash = await flashAfter(owner, await upload(owner, {}, { name: 'exactly.txt', type: 'text/plain', content: Buffer.alloc(10 * MB, 97) }));
    assert.equal(flash.type, 'success');
  });

  it('rejects files that are not allowed', async () => {
    const cases = [
      [{ name: 'virus.exe', type: 'application/octet-stream', content: 'MZ' }, /^"virus\.exe" is not an allowed file type\./],
      [{ name: 'page.html', type: 'text/html', content: '<script>alert(1)</script>' }, /is not an allowed file type/],
      [{ name: 'sneaky.png', type: 'image/png', content: 'I am really text' }, /^"sneaky\.png" does not look like a real PNG file\.$/],
      [{ name: 'photo.png', type: 'text/plain', content: PNG }, /is not an allowed file type/],
      [{ name: 'empty.txt', type: 'text/plain', content: '' }, /^"empty\.txt" is empty\.$/],
    ];
    for (const [file, message] of cases) {
      const flash = await flashAfter(owner, await upload(owner, {}, file));
      assert.equal(flash.type, 'error', file.name);
      assert.match(flash.message, message, file.name);
    }
    let flash = await flashAfter(owner, await upload(owner, { folderId: '' }, null));
    assert.deepEqual(flash, { type: 'error', message: 'Choose a file to upload.' });
    const res = await upload(owner, { folderId: '999999' }, { name: 'a.txt', type: 'text/plain', content: 'hello' });
    assert.equal(res.headers.location, '/');
    flash = await flashAfter(owner, res);
    assert.equal(flash.type, 'error');
    assert.equal(storedFiles().length, 3, 'rejected uploads are not stored');
  });

  it('shows file details', async () => {
    const res = await owner.get(`/files/${pngId}`);
    assert.equal(res.status, 200);
    assert.match(res.text, /<h1>beach\.png<\/h1>/);
    assert.match(res.text, new RegExp(`\\(${PNG.length} bytes\\)`));
    assert.match(res.text, /image\/png/);
    assert.match(res.text, /\d{4}, \d{2}:\d{2} UTC/);
    assert.match(res.text, new RegExp(`<a href="/folders/${photosId}">Photos</a>`));
  });

  it('downloads files with their names', async () => {
    let res = await owner.get(`/files/${pngId}/download`).buffer(true).parse(binary);
    assert.equal(res.status, 200);
    assert.ok(res.body.equals(PNG));
    assert.match(res.headers['content-disposition'], /^attachment; filename="?beach\.png"?$/);
    assert.equal(res.headers['content-type'], 'image/png');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');

    res = await owner.get(`/files/${notesId}/download`);
    assert.equal(res.text, notes);
    assert.match(res.headers['content-disposition'], /filename\*=UTF-8''r%C3%A9sum%C3%A9%20notes\.txt/);
  });

  it('moves files between folders', async () => {
    let flash = await flashAfter(owner, await owner.post(`/files/${notesId}/move`).type('form').send({ folderId: String(photosId) }));
    assert.deepEqual(flash, { type: 'success', message: 'Moved to "Photos".' });
    let page = await owner.get(`/folders/${photosId}`);
    assert.match(page.text, /beach\.png/);
    assert.match(page.text, /r\u00e9sum\u00e9 notes\.txt/);
    page = await owner.get('/');
    assert.match(page.text, /2 files/);

    flash = await flashAfter(owner, await owner.post(`/files/${notesId}/move`).type('form').send({ folderId: '' }));
    assert.equal(flash.message, 'Moved out of its folder.');
    flash = await flashAfter(owner, await owner.post(`/files/${notesId}/move`).type('form').send({ folderId: '424242' }));
    assert.equal(flash.type, 'error');
  });

  it('shares a folder with a link that expires', async () => {
    let flash = await flashAfter(owner, await owner.post(`/folders/${photosId}/share`).type('form').send({ duration: '2y' }));
    assert.equal(flash.type, 'error');

    const res = await owner.post(`/folders/${photosId}/share`).type('form').send({ duration: '10d' });
    assert.equal(res.headers.location, `/folders/${photosId}#sharing`);
    const page = await owner.get(`/folders/${photosId}`);
    const shareUrl = page.text.match(/class="share-url" type="text" value="([^"]+)"/)[1];
    const linkId = shareUrl.split('/share/')[1];
    const { rows } = await pool.query('SELECT expires_at FROM share_links WHERE id = $1', [linkId]);
    const days = (new Date(rows[0].expires_at) - Date.now()) / (24 * 60 * 60 * 1000);
    assert.ok(days > 9.99 && days <= 10, `link lasts ${days} days`);

    let shared = await guest.get(`/share/${linkId}`);
    assert.equal(shared.status, 200);
    assert.match(shared.text, /<h1>Photos<\/h1>/);
    assert.match(shared.text, /Shared by <strong>ada<\/strong>/);
    assert.match(shared.text, /beach\.png/);
    assert.doesNotMatch(shared.text, /r\u00e9sum\u00e9/);
    assert.doesNotMatch(shared.text, /href="\/files\//);

    const download = await guest.get(`/share/${linkId}/files/${pngId}/download`).buffer(true).parse(binary);
    assert.equal(download.status, 200);
    assert.ok(download.body.equals(PNG));
    assert.equal((await guest.get(`/share/${linkId}/files/${notesId}/download`)).status, 404);

    shared = await guest.get('/share/not-a-uuid');
    assert.equal(shared.status, 404);
    assert.match(shared.text, /Link not found/);
    assert.equal((await guest.get('/share/123e4567-e89b-42d3-a456-426614174000')).status, 404);

    await pool.query("UPDATE share_links SET expires_at = '2000-01-01T00:00:00Z' WHERE id = $1", [linkId]);
    shared = await guest.get(`/share/${linkId}`);
    assert.equal(shared.status, 410);
    assert.match(shared.text, /This link has expired/);
    assert.equal((await guest.get(`/share/${linkId}/files/${pngId}/download`)).status, 410);
    assert.doesNotMatch((await owner.get(`/folders/${photosId}`)).text, new RegExp(linkId));

    flash = await flashAfter(owner, await owner.post(`/folders/${photosId}/share/garbage/delete`));
    assert.equal(flash.type, 'error');
    flash = await flashAfter(owner, await owner.post(`/folders/${photosId}/share`));
    assert.deepEqual(flash, { type: 'error', message: 'Choose how long the link should work.' });
    flash = await flashAfter(owner, await owner.post('/folders'));
    assert.deepEqual(flash, { type: 'error', message: 'Give the folder a name.' });
    const rename = await owner.post(`/folders/${photosId}/edit`);
    assert.equal(rename.status, 400);
  });

  it('turns off share links', async () => {
    await owner.post(`/folders/${photosId}/share`).type('form').send({ duration: '1d' });
    const page = await owner.get(`/folders/${photosId}`);
    const linkId = page.text.match(/\/share\/([0-9a-f-]{36})"/)[1];
    const flash = await flashAfter(owner, await owner.post(`/folders/${photosId}/share/${linkId}/delete`));
    assert.equal(flash.message, 'The share link no longer works.');
    assert.equal((await guest.get(`/share/${linkId}`)).status, 404);
  });

  it("keeps other users out of someone's files", async () => {
    assert.equal((await other.get(`/files/${pngId}`)).status, 404);
    assert.equal((await other.get(`/files/${pngId}/download`)).status, 404);
    assert.equal((await other.get(`/folders/${photosId}`)).status, 404);
    assert.equal((await other.post(`/files/${pngId}/delete`)).status, 404);
    assert.equal((await other.post(`/files/${pngId}/move`).type('form').send({ folderId: '' })).status, 404);
    assert.equal((await other.post(`/folders/${photosId}/delete`)).status, 404);
    assert.equal((await other.post(`/folders/${photosId}/edit`).type('form').send({ name: 'Mine' })).status, 404);
    assert.equal((await other.post(`/folders/${photosId}/share`).type('form').send({ duration: '1d' })).status, 404);

    const res = await upload(other, { folderId: String(photosId) }, { name: 'x.txt', type: 'text/plain', content: 'x' });
    assert.equal(res.headers.location, '/');
    assert.equal((await flashAfter(other, res)).type, 'error');

    const home = await other.get('/');
    assert.match(home.text, /No folders yet/);
    assert.match(home.text, /Nothing here yet/);
  });

  it('deletes files', async () => {
    const res = await owner.post(`/files/${notesId}/delete`);
    assert.equal(res.headers.location, '/');
    assert.deepEqual(await flashAfter(owner, res), { type: 'success', message: 'Deleted "r\u00e9sum\u00e9 notes.txt".' });
    assert.equal((await owner.get(`/files/${notesId}`)).status, 404);
    assert.equal(storedFiles().length, 2);
  });

  it('deletes folders with their files and links', async () => {
    await owner.post(`/folders/${photosId}/share`).type('form').send({ duration: '7d' });
    const res = await owner.post(`/folders/${photosId}/delete`);
    assert.equal(res.headers.location, '/');
    assert.deepEqual(await flashAfter(owner, res), {
      type: 'success',
      message: 'Deleted the folder "Photos" and its 1 file.',
    });
    assert.equal(storedFiles().length, 1);
    const { rows } = await pool.query(
      'SELECT (SELECT COUNT(*) FROM files WHERE folder_id = $1)::int AS files, (SELECT COUNT(*) FROM share_links WHERE folder_id = $1)::int AS links',
      [photosId],
    );
    assert.deepEqual(rows[0], { files: 0, links: 0 });
    assert.equal((await owner.get(`/folders/${photosId}`)).status, 404);

    const empty = await flashAfter(owner, await owner.post(`/folders/${workId}/delete`));
    assert.equal(empty.message, 'Deleted the folder "WORK".');
  });
});
