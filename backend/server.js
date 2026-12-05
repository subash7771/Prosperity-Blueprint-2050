const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const express = require('express');
const multer = require('multer');
const { OAuth2Client } = require('google-auth-library');
const { DatabaseSync } = require('node:sqlite');
const mysql = require('mysql2/promise');

const localEnvironmentPath = path.resolve(__dirname, '..', '.env');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(localEnvironmentPath)) {
  process.loadEnvFile(localEnvironmentPath);
}

const scrypt = promisify(crypto.scrypt);
const dummyPasswordHash = `scrypt$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(64).toString('base64url')}`;
const app = express();
const port = Number(process.env.PORT) || 3000;
const production = process.env.NODE_ENV === 'production';
const host = process.env.HOST || (production ? '0.0.0.0' : '127.0.0.1');
const projectDirectory = path.resolve(__dirname, '..');
const defaultDataDirectory = production
  ? path.join(os.homedir(), 'nepal-prosperity-blueprint-data')
  : path.join(projectDirectory, 'data');
const dataDirectory = path.resolve(process.env.DATA_DIR || defaultDataDirectory);
const databasePath = path.join(dataDirectory, 'accounts.sqlite');
const sessionCookie = 'npb_session';
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const verificationLifetime = 30 * 60 * 1000;
const verificationCooldown = 60 * 1000;
const resendApiKey = process.env.RESEND_API_KEY;
const resendFromEmail = process.env.RESEND_FROM_EMAIL || 'subash@nijiloot.online';
const googleClientId = process.env.GOOGLE_CLIENT_ID;
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
const googleEnabled = Boolean(googleClientId && googleClientSecret);
const facebookAppId = process.env.FACEBOOK_APP_ID;
const facebookAppSecret = process.env.FACEBOOK_APP_SECRET;
const facebookEnabled = Boolean(facebookAppId && facebookAppSecret);
const publicBaseUrl = (process.env.PUBLIC_BASE_URL || (production
  ? 'https://nijiloot.online'
  : `http://localhost:${port}`)).replace(/\/+$/, '');
const googleOAuthClient = googleEnabled
  ? new OAuth2Client(googleClientId, googleClientSecret, `${publicBaseUrl}/auth/google/callback`)
  : null;
const mysqlEnabled = Boolean(process.env.DB_HOST && process.env.DB_NAME &&
  process.env.DB_USER && process.env.DB_PASSWORD);
const mysqlPool = mysqlEnabled ? mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  waitForConnections: true,
  connectionLimit: 5,
  connectTimeout: 10000
}) : null;

fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    photo_mime TEXT,
    photo_data BLOB,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS email_verification_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS email_verification_user ON email_verification_tokens(user_id);
  CREATE TABLE IF NOT EXISTS oauth_states (
    state_hash TEXT PRIMARY KEY,
    nonce TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS civic_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    public_id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    location TEXT NOT NULL,
    details TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    submitter_ip_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS civic_reports_status_created
    ON civic_reports(status, created_at DESC);
  CREATE TABLE IF NOT EXISTS site_visitors (
    visitor_hash TEXT PRIMARY KEY,
    first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);
const userColumns = new Set(database.prepare('PRAGMA table_info(users)').all().map(column => column.name));
for (const [column, definition] of [
  ['bio', "TEXT NOT NULL DEFAULT ''"],
  ['location', "TEXT NOT NULL DEFAULT ''"],
  ['phone', "TEXT NOT NULL DEFAULT ''"],
  ['photo_mime', 'TEXT'],
  ['photo_data', 'BLOB'],
  ['email_verified', 'INTEGER NOT NULL DEFAULT 1'],
  ['google_sub', 'TEXT'],
  ['facebook_sub', 'TEXT']
]) {
  if (!userColumns.has(column)) database.exec(`ALTER TABLE users ADD COLUMN ${column} ${definition}`);
}
database.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL');
database.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_facebook_sub ON users(facebook_sub) WHERE facebook_sub IS NOT NULL');
database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
async function initializeReportDatabase() {
  if (!mysqlPool) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS civic_reports (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      public_id VARCHAR(24) NOT NULL,
      title VARCHAR(140) NOT NULL,
      category VARCHAR(80) NOT NULL,
      location VARCHAR(120) NOT NULL,
      details TEXT NOT NULL,
      status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      user_id BIGINT UNSIGNED NULL,
      submitter_ip_hash CHAR(64) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reviewed_at DATETIME NULL,
      PRIMARY KEY (id),
      UNIQUE KEY civic_reports_public_id (public_id),
      KEY civic_reports_status_created (status, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS public_chat_messages (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id BIGINT UNSIGNED NULL,
      author_name VARCHAR(80) NOT NULL,
      topic VARCHAR(40) NOT NULL,
      message VARCHAR(500) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY public_chat_created (created_at, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  const sqliteReports = database.prepare(`
    SELECT public_id, title, category, location, details, status, user_id,
           submitter_ip_hash, created_at, reviewed_at
    FROM civic_reports
  `).all();
  for (const report of sqliteReports) {
    await mysqlPool.execute(`
      INSERT IGNORE INTO civic_reports (
        public_id, title, category, location, details, status, user_id,
        submitter_ip_hash, created_at, reviewed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      report.public_id,
      report.title,
      report.category,
      report.location,
      report.details,
      report.status,
      report.user_id,
      report.submitter_ip_hash,
      report.created_at,
      report.reviewed_at
    ]);
  }
}
const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 5, fieldSize: 1024 },
  fileFilter: (req, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      return callback(new Error('Choose a JPEG, PNG or WebP image.'));
    }
    callback(null, true);
  }
});

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.get('origin');
    if (origin) {
      try {
        if (new URL(origin).host !== req.get('host')) {
          return res.status(403).json({ error: 'Request origin is not allowed.' });
        }
      } catch {
        return res.status(403).json({ error: 'Request origin is not allowed.' });
      }
    }
  }
  next();
});
app.use('/api', express.json({ limit: '10kb', type: 'application/json' }));

const attempts = new Map();
const reportAttempts = new Map();
function limitAuthAttempts(req, res, next) {
  const now = Date.now();
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  let state = attempts.get(ip);
  if (!state || now - state.startedAt >= 15 * 60 * 1000) {
    state = { startedAt: now, count: 0 };
    attempts.set(ip, state);
  }
  if (attempts.size > 10000) {
    for (const [key, value] of attempts) {
      if (now - value.startedAt >= 15 * 60 * 1000) attempts.delete(key);
    }
  }
  if (state.count >= 10) {
    return res.status(429).json({ error: 'Too many attempts. Please try again later.' });
  }
  state.count += 1;
  next();
}

function limitReportAttempts(req, res, next) {
  const now = Date.now();
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  let state = reportAttempts.get(ip);
  if (!state || now - state.startedAt >= 60 * 60 * 1000) {
    state = { startedAt: now, count: 0 };
    reportAttempts.set(ip, state);
  }
  if (reportAttempts.size > 10000) {
    for (const [key, value] of reportAttempts) {
      if (now - value.startedAt >= 60 * 60 * 1000) reportAttempts.delete(key);
    }
  }
  if (state.count >= 5) {
    return res.status(429).json({ error: 'Report limit reached. Please try again later.' });
  }
  state.count += 1;
  next();
}

const governmentNewsFeeds = [
  {
    id: 'onlinekhabar',
    name: 'OnlineKhabar English',
    url: 'https://english.onlinekhabar.com/feed'
  },
  {
    id: 'ratopati',
    name: 'Ratopati English',
    url: 'https://english.ratopati.com/feed'
  }
];
const governmentNewsKeywords = /government|minister|cabinet|parliament|federal|prime minister|president|budget|policy|ministry|election|नेपाल सरकार|सरकार|प्रधानमन्त्री|मन्त्रिपरिषद|संसद|मन्त्री|बजेट|नीति|राष्ट्रपति|मन्त्रालय/i;
let governmentNewsCache = { expiresAt: 0, value: null };

function decodeXml(value = '') {
  const namedEntities = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    nbsp: ' ',
    quot: '"',
    ndash: '–',
    mdash: '—'
  };
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(x?[0-9a-f]+);/gi, (match, code) => {
      try {
        const radix = code.toLowerCase().startsWith('x') ? 16 : 10;
        return String.fromCodePoint(parseInt(code.replace(/^x/i, ''), radix));
      } catch {
        return match;
      }
    })
    .replace(/&([a-z]+);/gi, (match, name) => namedEntities[name.toLowerCase()] || match);
}

function xmlText(block, tagNames) {
  for (const tag of tagNames) {
    const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
    if (match) return decodeXml(match[1]).trim();
  }
  return '';
}

function stripMarkup(value) {
  return decodeXml(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeExternalUrl(value) {
  try {
    const url = new URL(decodeXml(value));
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function parseGovernmentFeed(xml, source) {
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  return items.map(block => {
    const title = stripMarkup(xmlText(block, ['title']));
    const description = stripMarkup(xmlText(block, ['description', 'content:encoded', 'summary']));
    const link = safeExternalUrl(xmlText(block, ['link', 'guid']));
    const publishedAt = xmlText(block, ['pubDate', 'dc:date', 'published', 'updated']);
    const timestamp = Date.parse(publishedAt);
    if (!link || !title || !governmentNewsKeywords.test(`${title} ${description}`)) return null;
    return {
      id: `${source.id}:${crypto.createHash('sha256').update(link).digest('hex').slice(0, 12)}`,
      title,
      summary: description.slice(0, 320),
      url: link,
      publishedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
      source: source.name,
      sourceId: source.id
    };
  }).filter(Boolean);
}

async function loadGovernmentNews() {
  if (governmentNewsCache.value && governmentNewsCache.expiresAt > Date.now()) {
    return governmentNewsCache.value;
  }
  const results = await Promise.allSettled(governmentNewsFeeds.map(async source => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(source.url, {
        headers: { Accept: 'application/rss+xml, application/xml, text/xml' },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`${source.name} returned HTTP ${response.status}`);
      const xml = await response.text();
      if (!xml.match(/<(?:rss|rdf:RDF|feed)\b/i)) throw new Error(`${source.name} did not return a feed`);
      return parseGovernmentFeed(xml, source);
    } finally {
      clearTimeout(timeout);
    }
  }));
  const items = results
    .filter(result => result.status === 'fulfilled')
    .flatMap(result => result.value)
    .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0))
    .slice(0, 30);
  const unavailable = results
    .map((result, index) => result.status === 'rejected'
      ? { source: governmentNewsFeeds[index].name, error: result.reason?.message || 'Feed unavailable' }
      : null)
    .filter(Boolean);
  if (!items.length && unavailable.length === governmentNewsFeeds.length) {
    throw new Error('Government news feeds are temporarily unavailable.');
  }
  const value = {
    generatedAt: new Date().toISOString(),
    items,
    sources: governmentNewsFeeds.map(({ id, name, url }) => ({ id, name, url })),
    unavailable
  };
  governmentNewsCache = { expiresAt: Date.now() + 10 * 60 * 1000, value };
  return value;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function createVerificationToken(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  database.prepare('DELETE FROM email_verification_tokens WHERE expires_at <= ?').run(now);
  database.prepare('DELETE FROM email_verification_tokens WHERE user_id = ?').run(userId);
  database.prepare(`
    INSERT INTO email_verification_tokens (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(hashToken(token), userId, now + verificationLifetime, now);
  return token;
}

async function sendVerificationEmail(user, token) {
  if (!resendApiKey) {
    const error = new Error('Email verification is not configured. Add RESEND_API_KEY in Hostinger.');
    error.code = 'EMAIL_NOT_CONFIGURED';
    throw error;
  }
  const verificationUrl = `${publicBaseUrl}/?verify=${encodeURIComponent(token)}#account`;
  const safeName = escapeHtml(user.name);
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      'Content-Type': 'application/json'
    },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      from: resendFromEmail,
      to: [user.email],
      subject: 'Verify your Nepal Prosperity Blueprint account',
      text: `Namaste ${user.name},\n\nPlease verify your email address to activate your account:\n${verificationUrl}\n\nThis link expires in 30 minutes. If you did not create an account, you can ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#1b263b"><h2>Verify your email address</h2><p>Namaste ${safeName},</p><p>Confirm your email to activate your Nepal Prosperity Blueprint account.</p><p><a href="${verificationUrl}" style="display:inline-block;padding:12px 20px;background:#2d6a4f;color:#fff;text-decoration:none;border-radius:8px">Verify email</a></p><p>This link expires in 30 minutes. नेपालीमा: आफ्नो खाता सक्रिय गर्न इमेल प्रमाणित गर्नुहोस्।</p><p>If you did not create an account, you can ignore this email.</p></div>`
    })
  });
  if (!response.ok) {
    const error = new Error(`Resend rejected the verification email (HTTP ${response.status}).`);
    error.code = 'EMAIL_DELIVERY_FAILED';
    throw error;
  }
}

function sendEmailError(res, error, email, userId) {
  if (error.code === 'EMAIL_NOT_CONFIGURED') {
    return res.status(503).json({
      error: 'Email verification is not configured yet. Please try again later.',
      email
    });
  }
  if (userId) database.prepare('DELETE FROM email_verification_tokens WHERE user_id = ?').run(userId);
  console.error('Verification email delivery failed:', error.message);
  return res.status(502).json({
    error: 'We could not send the verification email. Please try again shortly.',
    email,
    verificationRequired: true
  });
}

function getSessionToken(req) {
  const prefix = `${sessionCookie}=`;
  const cookie = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(prefix));
  const token = cookie ? cookie.slice(prefix.length) : '';
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

function publicUser(user) {
  const createdAt = new Date(`${user.created_at.replace(' ', 'T')}Z`);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    bio: user.bio || '',
    location: user.location || '',
    phone: user.phone || '',
    hasPhoto: Boolean(user.photo_mime),
    facebook: Boolean(user.facebook_sub),
    google: Boolean(user.google_sub),
    createdAt: Number.isNaN(createdAt.getTime()) ? null : createdAt.toISOString()
  };
}

function setSessionCookie(res, token) {
  res.cookie(sessionCookie, token, {
    httpOnly: true,
    secure: production,
    sameSite: 'lax',
    path: '/',
    maxAge: sessionLifetime
  });
}

function clearSessionCookie(res) {
  res.clearCookie(sessionCookie, {
    httpOnly: true,
    secure: production,
    sameSite: 'lax',
    path: '/'
  });
}

function getOAuthStateCookie(req) {
  const prefix = 'npb_google_state=';
  const cookie = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(prefix));
  const token = cookie ? cookie.slice(prefix.length) : '';
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

function clearOAuthStateCookie(res) {
  res.clearCookie('npb_google_state', {
    httpOnly: true,
    secure: production,
    sameSite: 'lax',
    path: '/auth/google/callback'
  });
}

function googleAuthRedirect(res, error) {
  res.redirect(`/?oauth_error=${encodeURIComponent(error)}#account`);
}

function facebookAuthRedirect(res, error) {
  res.redirect(`/?facebook_oauth_error=${encodeURIComponent(error)}#home`);
}

async function getGoogleIdentity(code, nonce) {
  if (!googleOAuthClient) throw new Error('Google sign-in is not configured.');
  const { tokens } = await googleOAuthClient.getToken(code);
  if (!tokens.id_token) throw new Error('Google did not return an ID token.');
  const ticket = await googleOAuthClient.verifyIdToken({
    idToken: tokens.id_token,
    audience: googleClientId
  });
  const identity = ticket.getPayload();
  if (
    !identity
    || typeof identity.sub !== 'string'
    || !identity.sub
    || identity.sub.length > 255
    || identity.nonce !== nonce
    || identity.email_verified !== true
    || typeof identity.email !== 'string'
    || identity.email.length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.email)
  ) {
    throw new Error('Google identity token failed validation.');
  }
  return {
    sub: identity.sub,
    email: identity.email.trim().toLowerCase(),
    name: typeof identity.name === 'string' && identity.name.trim()
      ? identity.name.trim().slice(0, 80)
      : identity.email.split('@')[0].slice(0, 80)
  };
}

async function findOrCreateGoogleUser(identity) {
  let user = database.prepare('SELECT * FROM users WHERE google_sub = ?').get(identity.sub);
  if (user) return user;

  user = database.prepare('SELECT * FROM users WHERE email = ?').get(identity.email);
  if (user) {
    if (user.google_sub && user.google_sub !== identity.sub) {
      throw new Error('This email is already linked to a different Google account.');
    }

    async function getFacebookIdentity(code) {
      const tokenUrl = new URL('https://graph.facebook.com/v23.0/oauth/access_token');
      tokenUrl.search = new URLSearchParams({
        client_id: facebookAppId,
        redirect_uri: `${publicBaseUrl}/auth/facebook/callback`,
        client_secret: facebookAppSecret,
        code
      }).toString();
      const tokenResponse = await fetch(tokenUrl, { signal: AbortSignal.timeout(10000) });
      const tokenData = await tokenResponse.json();
      if (!tokenResponse.ok || typeof tokenData.access_token !== 'string') {
        throw new Error(tokenData.error?.message || 'Facebook token exchange failed.');
      }
      const profileUrl = new URL('https://graph.facebook.com/v23.0/me');
      profileUrl.search = new URLSearchParams({
        fields: 'id,name,email',
        access_token: tokenData.access_token
      }).toString();
      const profileResponse = await fetch(profileUrl, { signal: AbortSignal.timeout(10000) });
      const profile = await profileResponse.json();
      if (!profileResponse.ok || typeof profile.id !== 'string' || profile.id.length > 255) {
        throw new Error(profile.error?.message || 'Facebook profile validation failed.');
      }
      const email = typeof profile.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email)
        ? profile.email.trim().toLowerCase()
        : `facebook-${profile.id}@facebook.invalid`;
      return {
        sub: profile.id,
        email,
        name: typeof profile.name === 'string' && profile.name.trim()
          ? profile.name.trim().slice(0, 80)
          : `Facebook user ${profile.id.slice(-6)}`
      };
    }

    async function findOrCreateFacebookUser(identity) {
      let user = database.prepare('SELECT * FROM users WHERE facebook_sub = ?').get(identity.sub);
      if (user) return user;
      user = database.prepare('SELECT * FROM users WHERE email = ?').get(identity.email);
      if (user) {
        if (user.facebook_sub && user.facebook_sub !== identity.sub) {
          throw new Error('This email is already linked to a different Facebook account.');
        }
        database.prepare('UPDATE users SET facebook_sub = ?, email_verified = 1 WHERE id = ?')
          .run(identity.sub, user.id);
        return database.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      }
      const passwordHash = await hashPassword(crypto.randomBytes(48).toString('base64url'));
      const result = database.prepare(`
        INSERT INTO users (name, email, password_hash, email_verified, facebook_sub)
        VALUES (?, ?, ?, 1, ?)
      `).run(identity.name, identity.email, passwordHash, identity.sub);
      return database.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
    }
    database.prepare('UPDATE users SET google_sub = ?, email_verified = 1 WHERE id = ?')
      .run(identity.sub, user.id);
    database.prepare('DELETE FROM email_verification_tokens WHERE user_id = ?').run(user.id);
    return database.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }

  const randomPassword = crypto.randomBytes(48).toString('base64url');
  const passwordHash = await hashPassword(randomPassword);
  try {
    const result = database.prepare(`
      INSERT INTO users (name, email, password_hash, email_verified, google_sub)
      VALUES (?, ?, ?, 1, ?)
    `).run(identity.name, identity.email, passwordHash, identity.sub);
    return database.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
  } catch (error) {
    if (error.code !== 'ERR_SQLITE_ERROR' || !/UNIQUE constraint failed/.test(error.message)) throw error;
    user = database.prepare('SELECT * FROM users WHERE email = ?').get(identity.email);
    if (!user || (user.google_sub && user.google_sub !== identity.sub)) throw error;
    database.prepare('UPDATE users SET google_sub = ?, email_verified = 1 WHERE id = ?')
      .run(identity.sub, user.id);
    database.prepare('DELETE FROM email_verification_tokens WHERE user_id = ?').run(user.id);
    return database.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }
}

function createSession(userId, res) {
  database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + sessionLifetime;
  database.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashToken(token), userId, expiresAt);
  setSessionCookie(res, token);
}

function findSessionUser(req) {
  const token = getSessionToken(req);
  if (!token) return null;
  const row = database.prepare(`
    SELECT users.id, users.name, users.email, users.bio, users.location, users.phone,
      users.photo_mime, users.created_at, users.google_sub, users.facebook_sub,
      sessions.token_hash
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(hashToken(token), Date.now());
  return row || null;
}

function requireSession(req, res, next) {
  const user = findSessionUser(req);
  if (!user) return res.status(401).json({ error: 'Please sign in to continue.' });
  req.authUser = user;
  next();
}

function getImageMime(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derivedKey = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64url')}$${derivedKey.toString('base64url')}`;
}

async function verifyPassword(password, storedHash) {
  const [algorithm, saltText, keyText] = storedHash.split('$');
  if (algorithm !== 'scrypt' || !saltText || !keyText) return false;
  const salt = Buffer.from(saltText, 'base64url');
  const expected = Buffer.from(keyText, 'base64url');
  if (salt.length !== 16 || expected.length !== 64) return false;
  const actual = await scrypt(password, salt, expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.post('/api/visitors', (req, res) => {
  const visitorId = typeof req.body?.visitorId === 'string' ? req.body.visitorId : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(visitorId)) {
    return res.status(400).json({ error: 'A valid visitor identifier is required.' });
  }
  const visitorHash = crypto.createHash('sha256').update(visitorId).digest('hex');
  database.prepare('INSERT OR IGNORE INTO site_visitors (visitor_hash) VALUES (?)').run(visitorHash);
  const visitor = database.prepare('SELECT COUNT(*) AS total FROM site_visitors').get();
  res.json({ visitors: visitor.total });
});
app.get('/api/government-updates', async (req, res, next) => {
  try {
    const sourceId = typeof req.query.source === 'string' ? req.query.source : 'all';
    if (sourceId !== 'all' && !governmentNewsFeeds.some(source => source.id === sourceId)) {
      return res.status(400).json({ error: 'Choose a valid news source.' });
    }
    const feed = await loadGovernmentNews();
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    res.json({
      ...feed,
      items: sourceId === 'all' ? feed.items : feed.items.filter(item => item.sourceId === sourceId)
    });
  } catch (error) {
    next(error);
  }
});
app.get('/api/auth/providers', (req, res) => res.json({
  google: googleEnabled,
  facebook: facebookEnabled
}));

app.get('/api/reports', async (req, res, next) => {
  try {
    if (!mysqlPool) {
      const reports = database.prepare(`
        SELECT public_id, title, category, location, details, created_at
        FROM civic_reports
        WHERE status = 'approved'
        ORDER BY datetime(created_at) DESC, id DESC
        LIMIT 50
      `).all();
      return res.json({ reports });
    }
    const [reports] = await mysqlPool.query(`
      SELECT public_id, title, category, location, details, created_at
      FROM civic_reports
      WHERE status = 'approved'
      ORDER BY created_at DESC, id DESC
      LIMIT 50
    `);
    res.json({ reports });
  } catch (error) {
    next(error);
  }
});

app.post('/api/reports', limitReportAttempts, async (req, res, next) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
  const location = typeof req.body?.location === 'string' ? req.body.location.trim() : '';
  const details = typeof req.body?.details === 'string' ? req.body.details.trim() : '';
  const allowedCategories = new Set([
    'Public Procurement',
    'Service Delivery',
    'Misuse of Funds',
    'Transparency & Records'
  ]);
  if (title.length < 8 || title.length > 140 ||
      !allowedCategories.has(category) ||
      location.length < 2 || location.length > 120 ||
      details.length < 20 || details.length > 2000) {
    return res.status(400).json({
      error: 'Provide a title (8–140 characters), location (2–120), details (20–2000), and a valid category.'
    });
  }
  const unsafeControlCharacters = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
  if ([title, location, details].some(value => unsafeControlCharacters.test(value))) {
    return res.status(400).json({ error: 'Remove unsupported control characters from the report.' });
  }
  const publicId = `NL-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const user = findSessionUser(req);
  try {
    const submitterIpHash = hashToken(ip);
    if (mysqlPool) {
      await mysqlPool.execute(`
        INSERT INTO civic_reports (
          public_id, title, category, location, details, user_id, submitter_ip_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `, [publicId, title, category, location, details, user?.id || null, submitterIpHash]);
    } else {
      database.prepare(`
        INSERT INTO civic_reports (
          public_id, title, category, location, details, user_id, submitter_ip_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(publicId, title, category, location, details, user?.id || null, submitterIpHash);
    }
    res.status(201).json({
      ok: true,
      publicId,
      status: 'pending',
      message: 'Report securely saved and queued for review.',
      database: mysqlPool ? 'hpanel-mysql' : 'local-sqlite'
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/chat/messages', async (req, res, next) => {
  try {
    if (!mysqlPool) return res.json({ messages: [], database: 'local' });
    const [messages] = await mysqlPool.query(`
      SELECT id, author_name, topic, message, created_at
      FROM public_chat_messages
      ORDER BY id DESC
      LIMIT 60
    `);
    res.json({ messages: messages.reverse() });
  } catch (error) {
    next(error);
  }
});

app.post('/api/chat/messages', requireSession, async (req, res, next) => {
  if (!req.authUser.facebook_sub) {
    return res.status(403).json({ error: 'Please sign in with Facebook to post in public chat.' });
  }
  if (!mysqlPool) {
    return res.status(503).json({ error: 'Public chat database is not available.' });
  }
  const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim() : '';
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const allowedTopics = new Set(['economy', 'good-gov', 'loopholes', 'villages']);
  if (!allowedTopics.has(topic) || message.length < 2 || message.length > 500) {
    return res.status(400).json({ error: 'Choose a valid topic and write 2–500 characters.' });
  }
  try {
    const windowStart = Date.now() - 60 * 1000;
    const [recent] = await mysqlPool.query(
      'SELECT COUNT(*) AS total FROM public_chat_messages WHERE user_id = ? AND created_at > FROM_UNIXTIME(?)',
      [req.authUser.id, Math.floor(windowStart / 1000)]
    );
    if (Number(recent[0].total) >= 3) {
      return res.status(429).json({ error: 'Please wait a minute before posting again.' });
    }
    await mysqlPool.execute(`
      INSERT INTO public_chat_messages (user_id, author_name, topic, message)
      VALUES (?, ?, ?, ?)
    `, [req.authUser.id, req.authUser.name, topic, message]);
    res.status(201).json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.get('/auth/google', limitAuthAttempts, (req, res) => {
  if (!googleEnabled) return googleAuthRedirect(res, 'not_configured');
  const state = crypto.randomBytes(32).toString('base64url');
  const nonce = crypto.randomBytes(32).toString('base64url');
  database.prepare('DELETE FROM oauth_states WHERE expires_at <= ?').run(Date.now());
  database.prepare('INSERT INTO oauth_states (state_hash, nonce, expires_at) VALUES (?, ?, ?)')
    .run(hashToken(state), nonce, Date.now() + 10 * 60 * 1000);
  res.cookie('npb_google_state', state, {
    httpOnly: true,
    secure: production,
    sameSite: 'lax',
    path: '/auth/google/callback',
    maxAge: 10 * 60 * 1000
  });
  const authorizationUrl = googleOAuthClient.generateAuthUrl({
    access_type: 'online',
    scope: ['openid', 'email', 'profile'],
    state,
    nonce,
    prompt: 'select_account'
  });
  res.redirect(authorizationUrl);
});

app.get('/auth/google/callback', async (req, res) => {
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const stateCookie = getOAuthStateCookie(req);
  const hasMatchingState = Boolean(
    stateCookie
    && /^[A-Za-z0-9_-]{43}$/.test(state)
    && stateCookie.length === state.length
    && crypto.timingSafeEqual(Buffer.from(stateCookie), Buffer.from(state))
  );
  const stateRecord = hasMatchingState
    ? database.prepare('SELECT nonce, expires_at FROM oauth_states WHERE state_hash = ?').get(hashToken(state))
    : null;
  if (stateCookie) clearOAuthStateCookie(res);
  if (stateRecord) database.prepare('DELETE FROM oauth_states WHERE state_hash = ?').run(hashToken(state));

  if (req.query.error) return googleAuthRedirect(res, 'cancelled');
  if (!googleEnabled) return googleAuthRedirect(res, 'not_configured');
  if (!stateRecord || stateRecord.expires_at <= Date.now()) return googleAuthRedirect(res, 'invalid_state');
  if (typeof req.query.code !== 'string' || req.query.code.length > 4096) {
    return googleAuthRedirect(res, 'invalid_response');
  }

  try {
    const identity = await getGoogleIdentity(req.query.code, stateRecord.nonce);
    const user = await findOrCreateGoogleUser(identity);
    createSession(user.id, res);
    res.redirect('/?oauth_success=google#account');
  } catch (error) {
    console.error('Google sign-in failed:', error.message);
    googleAuthRedirect(res, 'failed');
  }
});

app.get('/auth/facebook', limitAuthAttempts, (req, res) => {
  if (!facebookEnabled) return facebookAuthRedirect(res, 'not_configured');
  const state = crypto.randomBytes(32).toString('base64url');
  database.prepare('DELETE FROM oauth_states WHERE expires_at <= ?').run(Date.now());
  database.prepare('INSERT INTO oauth_states (state_hash, nonce, expires_at) VALUES (?, ?, ?)')
    .run(hashToken(state), 'facebook', Date.now() + 10 * 60 * 1000);
  res.cookie('npb_facebook_state', state, {
    httpOnly: true,
    secure: production,
    sameSite: 'lax',
    path: '/auth/facebook/callback',
    maxAge: 10 * 60 * 1000
  });
  const authorizationUrl = new URL('https://www.facebook.com/v23.0/dialog/oauth');
  authorizationUrl.search = new URLSearchParams({
    client_id: facebookAppId,
    redirect_uri: `${publicBaseUrl}/auth/facebook/callback`,
    state,
    scope: 'email,public_profile',
    response_type: 'code'
  }).toString();
  res.redirect(authorizationUrl.toString());
});

app.get('/auth/facebook/callback', async (req, res) => {
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const prefix = 'npb_facebook_state=';
  const stateCookieValue = (req.headers.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(prefix))?.slice(prefix.length) || '';
  const stateRecord = stateCookieValue && stateCookieValue === state
    ? database.prepare('SELECT nonce, expires_at FROM oauth_states WHERE state_hash = ?').get(hashToken(state))
    : null;
  res.clearCookie('npb_facebook_state', {
    httpOnly: true,
    secure: production,
    sameSite: 'lax',
    path: '/auth/facebook/callback'
  });
  if (stateRecord) database.prepare('DELETE FROM oauth_states WHERE state_hash = ?').run(hashToken(state));
  if (req.query.error) return facebookAuthRedirect(res, 'cancelled');
  if (!facebookEnabled) return facebookAuthRedirect(res, 'not_configured');
  if (!stateRecord || stateRecord.nonce !== 'facebook' || stateRecord.expires_at <= Date.now()) {
    return facebookAuthRedirect(res, 'invalid_state');
  }
  if (typeof req.query.code !== 'string' || req.query.code.length > 4096) {
    return facebookAuthRedirect(res, 'invalid_response');
  }
  try {
    const identity = await getFacebookIdentity(req.query.code);
    const user = await findOrCreateFacebookUser(identity);
    createSession(user.id, res);
    res.redirect('/?facebook_oauth_success=1#home');
  } catch (error) {
    console.error('Facebook sign-in failed:', error.message);
    facebookAuthRedirect(res, 'failed');
  }
});

app.get('/api/auth/me', (req, res) => {
  const user = findSessionUser(req);
  res.json({ user: user ? publicUser(user) : null });
});

app.get('/api/auth/photo', (req, res) => {
  const sessionUser = findSessionUser(req);
  if (!sessionUser) return res.status(401).json({ error: 'Please log in to view your photo.' });
  const photo = database.prepare('SELECT photo_mime, photo_data FROM users WHERE id = ?')
    .get(sessionUser.id);
  if (!photo?.photo_mime || !photo.photo_data) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', photo.photo_mime);
  res.setHeader('Content-Length', photo.photo_data.length);
  res.end(photo.photo_data);
});

app.post('/api/auth/register', limitAuthAttempts, async (req, res, next) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!name || name.length > 80) return res.status(400).json({ error: 'Enter a name of 1–80 characters.' });
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (password.length < 10 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be 10–128 characters long.' });
    }
    if (!resendApiKey) {
      return res.status(503).json({ error: 'Email verification is not configured yet. Please try again later.' });
    }

    const passwordHash = await hashPassword(password);
    let result;
    try {
      result = database.prepare('INSERT INTO users (name, email, password_hash, email_verified) VALUES (?, ?, ?, 0)')
        .run(name, email, passwordHash);
    } catch (error) {
      if (error.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint failed: users\.email/.test(error.message)) {
        return res.status(409).json({ error: 'An account with that email already exists.' });
      }
      throw error;
    }
    const user = database.prepare('SELECT id, name, email FROM users WHERE id = ?')
      .get(Number(result.lastInsertRowid));
    const token = createVerificationToken(user.id);
    try {
      await sendVerificationEmail(user, token);
    } catch (error) {
      return sendEmailError(res, error, email, user.id);
    }
    res.status(201).json({ verificationRequired: true, email });
  } catch (error) {
    next(error);
  }
});

app.post('/api/auth/verification/resend', limitAuthAttempts, async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (!resendApiKey) {
      return res.status(503).json({ error: 'Email verification is not configured yet. Please try again later.' });
    }
    const user = database.prepare('SELECT id, name, email, email_verified FROM users WHERE email = ?')
      .get(email);
    if (user && !user.email_verified) {
      const recentToken = database.prepare(`
        SELECT created_at FROM email_verification_tokens
        WHERE user_id = ? AND expires_at > ?
      `).get(user.id, Date.now());
      if (!recentToken || Date.now() - recentToken.created_at >= verificationCooldown) {
        const token = createVerificationToken(user.id);
        try {
          await sendVerificationEmail(user, token);
        } catch (error) {
          return sendEmailError(res, error, email, user.id);
        }
      }
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post('/api/auth/verify-email', (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return res.status(400).json({ error: 'This verification link is invalid or expired.' });
  }
  const verification = database.prepare(`
    SELECT email_verification_tokens.user_id
    FROM email_verification_tokens
    WHERE email_verification_tokens.token_hash = ? AND email_verification_tokens.expires_at > ?
  `).get(hashToken(token), Date.now());
  if (!verification) {
    database.prepare('DELETE FROM email_verification_tokens WHERE expires_at <= ?').run(Date.now());
    return res.status(400).json({ error: 'This verification link is invalid or expired.' });
  }
  database.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(verification.user_id);
  database.prepare('DELETE FROM email_verification_tokens WHERE user_id = ?').run(verification.user_id);
  res.json({ ok: true });
});

app.post('/api/auth/login', limitAuthAttempts, async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const user = database.prepare('SELECT id, name, email, bio, location, phone, photo_mime, password_hash, created_at, email_verified FROM users WHERE email = ?').get(email);
    const passwordHash = user?.password_hash || dummyPasswordHash;
    const valid = password.length <= 128 && await verifyPassword(password, passwordHash);
    if (!user || !valid) return res.status(401).json({ error: 'Email or password is incorrect.' });
    if (!user.email_verified) {
      return res.status(403).json({
        error: 'Please verify your email address before logging in.',
        verificationRequired: true,
        email: user.email
      });
    }
    createSession(user.id, res);
    res.json({ user: publicUser(user) });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/auth/profile', requireSession, avatarUpload.single('photo'), (req, res) => {
  const sessionUser = req.authUser;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 80) {
    return res.status(400).json({ error: 'Enter a name of 1–80 characters.' });
  }
  const bio = typeof req.body.bio === 'string' ? req.body.bio.trim() : '';
  const location = typeof req.body.location === 'string' ? req.body.location.trim() : '';
  const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
  if (bio.length > 500) return res.status(400).json({ error: 'Bio must be 500 characters or fewer.' });
  if (location.length > 100) return res.status(400).json({ error: 'Location must be 100 characters or fewer.' });
  if (phone.length > 30 || (phone && !/^[+()\d.\-\s]+$/.test(phone))) {
    return res.status(400).json({ error: 'Enter a valid phone number of 30 characters or fewer.' });
  }

  const removePhoto = req.body.removePhoto === 'true';
  const photoMime = req.file ? getImageMime(req.file.buffer) : null;
  if (req.file && !photoMime) return res.status(400).json({ error: 'The uploaded file is not a valid JPEG, PNG or WebP image.' });
  database.prepare(`
    UPDATE users SET
      name = ?, bio = ?, location = ?, phone = ?,
      photo_mime = CASE WHEN ? THEN NULL WHEN ? IS NOT NULL THEN ? ELSE photo_mime END,
      photo_data = CASE WHEN ? THEN NULL WHEN ? IS NOT NULL THEN ? ELSE photo_data END
    WHERE id = ?
  `).run(
    name, bio, location, phone,
    removePhoto ? 1 : 0, req.file ? 1 : null, photoMime, removePhoto ? 1 : 0, req.file ? 1 : null,
    req.file ? req.file.buffer : null, sessionUser.id
  );
  const user = database.prepare('SELECT id, name, email, bio, location, phone, photo_mime, created_at FROM users WHERE id = ?')
    .get(sessionUser.id);
  res.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  const token = getSessionToken(req);
  if (token) database.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get(['/links', '/links.html'], (req, res) => res.redirect('/#nijiloot-reports'));
app.get('/auth.js', (req, res) => res.sendFile(path.join(projectDirectory, 'auth.js')));
app.get('/report.js', (req, res) => res.sendFile(path.join(projectDirectory, 'report.js')));
app.get('/locations.json', (req, res) => res.sendFile(path.join(projectDirectory, 'locations.json')));
app.use('/images', express.static(path.join(projectDirectory, 'images'), {
  dotfiles: 'deny',
  index: false,
  maxAge: '1d'
}));
app.use(express.static(path.join(projectDirectory, 'dist'), {
  dotfiles: 'deny',
  index: false,
  maxAge: production ? '1h' : 0
}));
app.get(['/', '/index.html'], (req, res, next) => {
  res.sendFile(path.join(projectDirectory, 'dist', 'index.html'), error => {
    if (error) next(error);
  });
});
app.get(/.*/, (req, res, next) => {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    return res.status(400).send('Invalid URL');
  }
  if (decodedPath === '/नेपाल.html') {
    return res.sendFile(path.join(projectDirectory, 'dist', 'index.html'), error => {
      if (error) next(error);
    });
  }
  if (req.accepts('html') && !decodedPath.startsWith('/api/')) {
    return res.sendFile(path.join(projectDirectory, 'dist', 'index.html'), error => {
      if (error) next(error);
    });
  }
  next();
});
app.use((req, res) => res.status(404).send('Not found'));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof multer.MulterError) {
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({
      error: status === 413 ? 'Photo must be 2 MB or smaller.' : 'Invalid photo upload.'
    });
  }
  if (error.message === 'Choose a JPEG, PNG or WebP image.') {
    return res.status(400).json({ error: error.message });
  }
  console.error('Request failed:', error);
  res.status(error.status === 400 ? 400 : 500).json({
    error: error.status === 400 ? 'Invalid request body.' : 'An unexpected server error occurred.'
  });
});

let server;
async function start() {
  await initializeReportDatabase();
  server = app.listen(port, host, () => {
    console.log(`Website server listening at http://${host}:${port}`);
    console.log(`Civic reports database: ${mysqlPool ? 'hPanel MySQL' : 'local SQLite'}`);
  });
}
start().catch(error => {
  console.error('Server startup failed:', error);
  process.exitCode = 1;
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    const close = () => {
      database.close();
      if (mysqlPool) mysqlPool.end().finally(() => process.exit(0));
      else process.exit(0);
    };
    if (server) server.close(close);
    else close();
  });
}
