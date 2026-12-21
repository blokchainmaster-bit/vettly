import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

export function openDb(file) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tokens (
      addr TEXT PRIMARY KEY, version INTEGER NOT NULL, symbol TEXT, name TEXT, image TEXT, description TEXT,
      twitter TEXT, telegram TEXT, website TEXT, deployer TEXT NOT NULL, fee_recipient TEXT, pair TEXT NOT NULL,
      pool_id TEXT, token_is0 INTEGER, curve TEXT, threshold REAL, created_block INTEGER NOT NULL, created_ts INTEGER NOT NULL,
      creator_tax_bps INTEGER, buyback INTEGER, graduated INTEGER NOT NULL DEFAULT 0, grad_ts INTEGER,
      price_eth REAL, last_trade_ts INTEGER, raised_eth REAL NOT NULL DEFAULT 0, supply REAL NOT NULL DEFAULT 1e9,
      peak_mcap_eth REAL NOT NULL DEFAULT 0, pool_key TEXT
    );
    CREATE INDEX IF NOT EXISTS tokens_created ON tokens(created_ts);
    CREATE INDEX IF NOT EXISTS tokens_pool ON tokens(pool_id);
    CREATE INDEX IF NOT EXISTS tokens_curve ON tokens(curve);
    CREATE INDEX IF NOT EXISTS tokens_deployer ON tokens(deployer);
    CREATE TABLE IF NOT EXISTS trades (
      token TEXT NOT NULL, block INTEGER NOT NULL, ts INTEGER NOT NULL, tx TEXT NOT NULL, li INTEGER NOT NULL,
      trader TEXT NOT NULL, side TEXT NOT NULL, eth REAL NOT NULL, amount REAL NOT NULL, price_eth REAL NOT NULL,
      PRIMARY KEY (tx, li)
    );
    CREATE INDEX IF NOT EXISTS trades_token_ts ON trades(token, ts);
    CREATE INDEX IF NOT EXISTS trades_ts ON trades(ts);
    CREATE INDEX IF NOT EXISTS trades_trader ON trades(trader);
    CREATE TABLE IF NOT EXISTS balances (token TEXT NOT NULL, holder TEXT NOT NULL, bal REAL NOT NULL, first_ts INTEGER, PRIMARY KEY (token, holder));
    CREATE INDEX IF NOT EXISTS balances_token ON balances(token, bal);
    CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, token TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, tx TEXT, eth REAL);
    CREATE INDEX IF NOT EXISTS alerts_ts ON alerts(ts);
    CREATE TABLE IF NOT EXISTS checks (token TEXT PRIMARY KEY, ts INTEGER NOT NULL, result TEXT NOT NULL);
  `);
  return db;
}

export const kv = {
  get: (db, k, d = null) => db.prepare("SELECT v FROM kv WHERE k=?").get(k)?.v ?? d,
  set: (db, k, v) => db.prepare("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k, String(v)),
};
