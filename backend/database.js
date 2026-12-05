const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function createLocalDatabase(dataDirectory) {
  fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(path.join(path.resolve(dataDirectory), 'accounts.sqlite'));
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
  return database;
}

module.exports = { createLocalDatabase };