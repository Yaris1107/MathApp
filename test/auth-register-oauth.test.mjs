import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { JSDOM } from 'jsdom';
import { ObjectId } from 'mongodb';
import { assigned, valid } from '../lib/education-access.js';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// 1. Primary level is removed from policy
assert.deepEqual(globalThis.MathAppEducation.levels, ['lower_secondary', 'upper_secondary', 'university']);
assert.equal(globalThis.MathAppEducation.modules.primary, undefined);

// 2. login.html UI has register tab + Google/Facebook OAuth buttons
{
  const loginHtml = read('login.html');
  const dom = new JSDOM(loginHtml, { url: 'https://math.test/login.html', runScripts: 'outside-only' });
  const { document } = dom.window;
  assert.ok(document.getElementById('tabAuthLogin'));
  assert.ok(document.getElementById('tabAuthRegister'));
  assert.ok(document.getElementById('registerForm'));
  assert.ok(document.getElementById('btnGoogleAuth'));
  assert.ok(document.getElementById('btnFacebookAuth'));
  assert.equal(document.getElementById('registerForm').hidden, true);
  assert.equal(dom.window.getComputedStyle(document.getElementById('registerForm')).display, 'none');
  assert.notEqual(dom.window.getComputedStyle(document.getElementById('loginForm')).display, 'none');
  dom.window.close();
}

// 3. api/auth.js: local registration + Google/Facebook OAuth
const usersStore = [];
const db = {
  collection(name) {
    if (name !== 'users') return { async insertOne() { return { insertedId: new ObjectId() }; } };
    return {
      async createIndex() {},
      async findOne(query) {
        return usersStore.find(u => Object.entries(query).every(([k, v]) => u[k] === v)) || null;
      },
      async countDocuments() { return usersStore.length; },
      async insertOne(doc) {
        const _id = new ObjectId();
        const saved = { ...doc, _id };
        usersStore.push(saved);
        return { insertedId: _id };
      },
      async updateOne(query, update) {
        const u = usersStore.find(row => String(row._id) === String(query._id));
        if (u && update.$set) Object.assign(u, update.$set);
        return { matchedCount: u ? 1 : 0 };
      }
    };
  }
};

function makeRes() {
  return {
    code: 0,
    headers: {},
    body: null,
    getHeader(k) { return this.headers[k]; },
    setHeader(k, v) { this.headers[k] = v; },
    status(n) { this.code = n; return this; },
    json(b) { this.body = b; return this; },
    end() { return this; }
  };
}

let lastSigned = null;
const authCode = read('api/auth.js')
  .replace(/^import[\s\S]*?;\n/gm, '')
  .replace('export default async function', 'async function');

const prevFetch = globalThis.fetch;
const prevEnv = {
  JWT_SECRET: process.env.JWT_SECRET,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  FACEBOOK_APP_ID: process.env.FACEBOOK_APP_ID,
  FACEBOOK_APP_SECRET: process.env.FACEBOOK_APP_SECRET
};

try {
  process.env.JWT_SECRET = 'test-secret-key-with-at-least-32-characters-1234';
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.FACEBOOK_APP_ID;
  delete process.env.FACEBOOK_APP_SECRET;

  const handler = new Function(
    'assigned', 'valid', 'getDb', 'bcrypt', 'crypto',
    'clearSessionCookie', 'getSession', 'setSessionCookie', 'signSession', 'recordActivity',
    authCode + '; return handler;'
  )(
    assigned,
    valid,
    async () => db,
    bcrypt,
    crypto,
    () => {},
    async () => null,
    (res, tok) => { lastSigned = tok; res.setHeader('Set-Cookie', `vmo_session=${tok}`); },
    (user) => `tok:${user.username}`,
    async () => {}
  );

  // Local register: success
  {
    const res = makeRes();
    await handler({
      method: 'POST',
      headers: {},
      body: {
        action: 'register',
        fullName: 'Nguyen Van A',
        username: 'student_a',
        email: 'a@example.com',
        password: 'password123',
        educationLevels: ['lower_secondary']
      }
    }, res);
    assert.equal(res.code, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.user.username, 'student_a');
    assert.deepEqual(res.body.user.educationLevels, ['lower_secondary']);
    assert.equal(lastSigned, 'tok:student_a');
  }

  // Duplicate username rejected
  {
    const res = makeRes();
    await handler({
      method: 'POST',
      headers: {},
      body: { action: 'register', username: 'student_a', password: 'password123' }
    }, res);
    assert.equal(res.code, 409);
  }

  // Unconfigured Google OAuth redirects cleanly
  {
    const res = makeRes();
    await handler({ method: 'GET', headers: { host: 'math.test' }, query: { provider: 'google' } }, res);
    assert.equal(res.code, 302);
    assert.equal(res.headers.Location, '/login.html?oauth_error=not_configured&provider=google');
  }

  // Configured Google OAuth redirects to Google, then callback creates user & signs session
  process.env.GOOGLE_CLIENT_ID = 'g-id';
  process.env.GOOGLE_CLIENT_SECRET = 'g-secret';
  {
    const initRes = makeRes();
    await handler({ method: 'GET', headers: { host: 'math.test', 'x-forwarded-proto': 'https' }, query: { provider: 'google' } }, initRes);
    assert.equal(initRes.code, 302);
    const authUrl = new URL(initRes.headers.Location);
    assert.equal(authUrl.origin, 'https://accounts.google.com');
    const state = authUrl.searchParams.get('state');
    const stateCookie = initRes.headers['Set-Cookie'].find(c => c.startsWith('vmo_oauth_state=')).split(';')[0];

    globalThis.fetch = async (url) => {
      if (String(url).includes('oauth2.googleapis.com/token')) {
        return { json: async () => ({ access_token: 'g-access-token' }) };
      }
      if (String(url).includes('googleapis.com/oauth2/v3/userinfo')) {
        return { json: async () => ({ sub: 'google-12345', name: 'Google User', email: 'guser@gmail.com', picture: 'https://img.test/g.png' }) };
      }
      throw new Error('Unexpected fetch ' + url);
    };

    const cbRes = makeRes();
    await handler({
      method: 'GET',
      headers: { host: 'math.test', 'x-forwarded-proto': 'https', cookie: stateCookie },
      query: { provider: 'google', code: 'auth-code-1', state }
    }, cbRes);
    assert.equal(cbRes.code, 302);
    assert.equal(cbRes.headers.Location, '/login.html?oauth=success');
    const created = usersStore.find(u => u.oauthProvider === 'google' && u.oauthId === 'google-12345');
    assert.ok(created);
    assert.equal(created.role, 'student');
    assert.deepEqual(created.educationLevels, ['lower_secondary', 'upper_secondary']);
  }

  // Configured Facebook OAuth redirects to Facebook & callback creates user
  process.env.FACEBOOK_APP_ID = 'fb-id';
  process.env.FACEBOOK_APP_SECRET = 'fb-secret';
  {
    const initRes = makeRes();
    await handler({ method: 'GET', headers: { host: 'math.test', 'x-forwarded-proto': 'https' }, query: { provider: 'facebook' } }, initRes);
    assert.equal(initRes.code, 302);
    const authUrl = new URL(initRes.headers.Location);
    assert.equal(authUrl.origin, 'https://www.facebook.com');
    const state = authUrl.searchParams.get('state');
    const stateCookie = initRes.headers['Set-Cookie'].find(c => c.startsWith('vmo_oauth_state=')).split(';')[0];

    globalThis.fetch = async (url) => {
      if (String(url).includes('graph.facebook.com/v19.0/oauth/access_token')) {
        return { json: async () => ({ access_token: 'fb-access-token' }) };
      }
      if (String(url).includes('graph.facebook.com/me')) {
        return { json: async () => ({ id: 'fb-99999', name: 'Facebook User', email: 'fbuser@fb.test', picture: { data: { url: 'https://img.test/fb.png' } } }) };
      }
      throw new Error('Unexpected fetch ' + url);
    };

    const cbRes = makeRes();
    await handler({
      method: 'GET',
      headers: { host: 'math.test', 'x-forwarded-proto': 'https', cookie: stateCookie },
      query: { provider: 'facebook', code: 'fb-code-1', state }
    }, cbRes);
    assert.equal(cbRes.code, 302);
    assert.equal(cbRes.headers.Location, '/login.html?oauth=success');
    const created = usersStore.find(u => u.oauthProvider === 'facebook' && u.oauthId === 'fb-99999');
    assert.ok(created);
    assert.equal(created.fullName, 'Facebook User');
  }
} finally {
  globalThis.fetch = prevFetch;
  for (const [k, v] of Object.entries(prevEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

console.log('Registration, Google/Facebook OAuth and primary-level removal: OK');
