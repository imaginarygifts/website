import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import worker from './src/worker.js';

const ROOT_DIR = process.cwd();

function getCliArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const inline = process.argv.find((arg) => arg.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : undefined;
}

const PORT = Number(getCliArg('--port') || process.env.PORT || 3000) || 3000;
const HOST = getCliArg('--host') || process.env.HOST || '0.0.0.0';

interface D1Result {
  results: Record<string, unknown>[];
  success: boolean;
  meta: {
    changes: number;
  };
}

interface D1PreparedStatement {
  sql: string;
  params: unknown[];
  bind(...values: unknown[]): D1PreparedStatement;
  first(): Promise<Record<string, unknown> | null>;
  all(): Promise<D1Result>;
  run(): Promise<{ success: boolean; meta: { changes: number } }>;
}

interface D1DatabaseBinding {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

interface R2HttpMetadata {
  contentType?: string;
  cacheControl?: string;
}

interface R2ObjectResult {
  key: string;
  size: number;
  uploaded: string;
  httpMetadata?: R2HttpMetadata;
  body?: ReadableStream<Uint8Array> | Uint8Array;
}

interface R2BucketBinding {
  get(key: string): Promise<R2ObjectResult | null>;
  head(key: string): Promise<R2ObjectResult | null>;
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | Buffer | string,
    options?: { httpMetadata?: R2HttpMetadata }
  ): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: {
    prefix?: string;
    limit?: number;
  }): Promise<{ objects: Array<{ key: string; size: number; uploaded: string }> }>;
}

interface WorkerEnv {
  DB: D1DatabaseBinding;
  BUCKET: R2BucketBinding;
  ASSETS: { fetch(request: Request): Promise<Response> };
  SETUP_KEY?: string;
}

/* ============================================================================
   D1 ADAPTERS: Remote Cloudflare D1 REST API or Local node:sqlite Fallback
   ============================================================================ */

function createRemoteD1(
  accountId: string,
  databaseId: string,
  apiToken: string
): D1DatabaseBinding {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
    accountId
  )}/d1/database/${encodeURIComponent(databaseId)}/query`;

  async function executeSingle(sql: string, params: unknown[]): Promise<D1Result> {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sql, params }),
    });

    const payload = (await response.json().catch(() => null)) as {
      success?: boolean;
      errors?: Array<{ message?: string }>;
      result?: Array<{
        results?: Record<string, unknown>[];
        success?: boolean;
        meta?: { changes?: number };
      }>;
    } | null;

    if (!response.ok || !payload?.success) {
      const msg =
        payload?.errors?.[0]?.message ||
        `Cloudflare D1 request failed with status ${response.status}`;
      throw new Error(msg);
    }

    const firstResult = payload.result?.[0];
    return {
      results: firstResult?.results ?? [],
      success: firstResult?.success ?? true,
      meta: {
        changes: Number(firstResult?.meta?.changes ?? 0),
      },
    };
  }

  function makeStatement(sql: string, params: unknown[] = []): D1PreparedStatement {
    return {
      sql,
      params,
      bind(...values: unknown[]) {
        return makeStatement(sql, values);
      },
      async first() {
        const res = await executeSingle(sql, params);
        return res.results[0] ?? null;
      },
      async all() {
        return executeSingle(sql, params);
      },
      async run() {
        const res = await executeSingle(sql, params);
        return { success: res.success, meta: res.meta };
      },
    };
  }

  return {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(statements: D1PreparedStatement[]) {
      const results: D1Result[] = [];
      for (const stmt of statements) {
        results.push(await executeSingle(stmt.sql, stmt.params));
      }
      return results;
    },
  };
}

function createLocalD1(): D1DatabaseBinding {
  const dataDir = path.join(ROOT_DIR, '.local-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'd1.sqlite');
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA busy_timeout = 5000;');
  sqlite.exec('PRAGMA foreign_keys = ON;');

  const migrationPath = path.join(ROOT_DIR, 'migrations', '0001_initial_schema.sql');
  if (fs.existsSync(migrationPath)) {
    const schemaSql = fs.readFileSync(migrationPath, 'utf-8');
    sqlite.exec(schemaSql);
  } else {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (collection, id)
      );
      CREATE TABLE IF NOT EXISTS admins (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'admin',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        admin_id TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
    `);
  }

  function toSqlParams(params: unknown[]): Array<string | number | null | Uint8Array> {
    return params.map((value) => {
      if (value === undefined || value === null) return null;
      if (typeof value === 'boolean') return value ? 1 : 0;
      if (typeof value === 'number' || typeof value === 'string') return value;
      if (value instanceof Uint8Array) return value;
      return String(value);
    });
  }

  function runStatement(sql: string, params: unknown[]): D1Result {
    const stmt = sqlite.prepare(sql);
    const bound = toSqlParams(params);
    const trimmed = sql.trimStart().toUpperCase();
    if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.startsWith('WITH')) {
      const rows = stmt.all(...bound) as Record<string, unknown>[];
      return {
        results: rows,
        success: true,
        meta: { changes: 0 },
      };
    }
    const info = stmt.run(...bound);
    return {
      results: [],
      success: true,
      meta: { changes: Number(info.changes ?? 0) },
    };
  }

  function makeStatement(sql: string, params: unknown[] = []): D1PreparedStatement {
    return {
      sql,
      params,
      bind(...values: unknown[]) {
        return makeStatement(sql, values);
      },
      async first() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...toSqlParams(params)) as Record<string, unknown> | undefined;
        return row ?? null;
      },
      async all() {
        return runStatement(sql, params);
      },
      async run() {
        const res = runStatement(sql, params);
        return { success: res.success, meta: res.meta };
      },
    };
  }

  return {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(statements: D1PreparedStatement[]) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results: D1Result[] = [];
        for (const stmt of statements) {
          results.push(runStatement(stmt.sql, stmt.params));
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

/* ============================================================================
   R2 ADAPTERS: Remote Cloudflare R2 (S3 API) or Local Filesystem Fallback
   ============================================================================ */

async function streamToBuffer(
  value: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | Buffer | string
): Promise<Buffer> {
  if (typeof value === 'string') return Buffer.from(value, 'utf-8');
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value instanceof ArrayBuffer) return Buffer.from(value);

  const reader = value.getReader();
  const chunks: Buffer[] = [];
  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    if (chunk) chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function createRemoteR2(
  accountId: string,
  accessKeyId: string,
  secretAccessKey: string,
  bucketName: string
): R2BucketBinding {
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return {
    async get(key: string) {
      try {
        const res = await client.send(
          new GetObjectCommand({ Bucket: bucketName, Key: key })
        );
        if (!res.Body) return null;
        const bytes = await res.Body.transformToByteArray();
        return {
          key,
          size: Number(res.ContentLength ?? bytes.byteLength),
          uploaded: (res.LastModified ?? new Date()).toISOString(),
          httpMetadata: {
            contentType: res.ContentType,
            cacheControl: res.CacheControl,
          },
          body: bytes,
        };
      } catch (err: unknown) {
        const code = (err as { name?: string; $metadata?: { httpStatusCode?: number } })?.name;
        const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
        if (code === 'NoSuchKey' || code === 'NotFound' || status === 404) {
          return null;
        }
        throw err;
      }
    },

    async head(key: string) {
      try {
        const res = await client.send(
          new HeadObjectCommand({ Bucket: bucketName, Key: key })
        );
        return {
          key,
          size: Number(res.ContentLength ?? 0),
          uploaded: (res.LastModified ?? new Date()).toISOString(),
          httpMetadata: {
            contentType: res.ContentType,
            cacheControl: res.CacheControl,
          },
        };
      } catch (err: unknown) {
        const code = (err as { name?: string })?.name;
        const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
        if (code === 'NotFound' || code === 'NoSuchKey' || status === 404) {
          return null;
        }
        throw err;
      }
    },

    async put(key, value, options) {
      const body = await streamToBuffer(value);
      await client.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: key,
          Body: body,
          ContentType: options?.httpMetadata?.contentType || 'application/octet-stream',
          CacheControl: options?.httpMetadata?.cacheControl,
        })
      );
    },

    async delete(key: string) {
      await client.send(new DeleteObjectCommand({ Bucket: bucketName, Key: key }));
    },

    async list(options) {
      const res = await client.send(
        new ListObjectsV2Command({
          Bucket: bucketName,
          Prefix: options?.prefix || '',
          MaxKeys: options?.limit || 500,
        })
      );
      return {
        objects: (res.Contents ?? [])
          .filter((item): item is { Key: string; Size?: number; LastModified?: Date } =>
            Boolean(item.Key)
          )
          .map((item) => ({
            key: item.Key,
            size: Number(item.Size ?? 0),
            uploaded: (item.LastModified ?? new Date()).toISOString(),
          })),
      };
    },
  };
}

function createLocalR2(): R2BucketBinding {
  const bucketRoot = path.join(ROOT_DIR, '.local-data', 'r2');
  fs.mkdirSync(bucketRoot, { recursive: true });

  function resolveKey(key: string): string {
    const cleaned = key.replace(/^\/+/, '');
    const full = path.resolve(bucketRoot, cleaned);
    if (!full.startsWith(bucketRoot + path.sep)) {
      throw new Error('Invalid storage key');
    }
    return full;
  }

  function metaPathFor(filePath: string): string {
    return filePath + '.r2meta.json';
  }

  async function walkFiles(dir: string, out: string[] = []): Promise<string[]> {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walkFiles(full, out);
      } else if (!entry.name.endsWith('.r2meta.json')) {
        out.push(full);
      }
    }
    return out;
  }

  return {
    async get(key: string) {
      const filePath = resolveKey(key);
      try {
        const [data, stat] = await Promise.all([fsp.readFile(filePath), fsp.stat(filePath)]);
        const metaRaw = await fsp.readFile(metaPathFor(filePath), 'utf-8').catch(() => null);
        const meta = metaRaw ? (JSON.parse(metaRaw) as R2HttpMetadata) : {};
        return {
          key,
          size: stat.size,
          uploaded: stat.mtime.toISOString(),
          httpMetadata: meta,
          body: new Uint8Array(data),
        };
      } catch {
        return null;
      }
    },

    async head(key: string) {
      const filePath = resolveKey(key);
      try {
        const stat = await fsp.stat(filePath);
        const metaRaw = await fsp.readFile(metaPathFor(filePath), 'utf-8').catch(() => null);
        const meta = metaRaw ? (JSON.parse(metaRaw) as R2HttpMetadata) : {};
        return {
          key,
          size: stat.size,
          uploaded: stat.mtime.toISOString(),
          httpMetadata: meta,
        };
      } catch {
        return null;
      }
    },

    async put(key, value, options) {
      const filePath = resolveKey(key);
      await fsp.mkdir(path.dirname(filePath), { recursive: true });
      const buffer = await streamToBuffer(value);
      await fsp.writeFile(filePath, buffer);
      await fsp.writeFile(
        metaPathFor(filePath),
        JSON.stringify(options?.httpMetadata ?? {}),
        'utf-8'
      );
    },

    async delete(key: string) {
      const filePath = resolveKey(key);
      await fsp.rm(filePath, { force: true });
      await fsp.rm(metaPathFor(filePath), { force: true });
    },

    async list(options) {
      const prefix = options?.prefix || '';
      const limit = options?.limit || 500;
      const allFiles = await walkFiles(bucketRoot);
      const objects: Array<{ key: string; size: number; uploaded: string }> = [];

      for (const filePath of allFiles) {
        const relKey = path.relative(bucketRoot, filePath).split(path.sep).join('/');
        if (prefix && !relKey.startsWith(prefix)) continue;
        const stat = await fsp.stat(filePath);
        objects.push({
          key: relKey,
          size: stat.size,
          uploaded: stat.mtime.toISOString(),
        });
        if (objects.length >= limit) break;
      }

      return { objects };
    },
  };
}

/* ============================================================================
   STATIC ASSETS ADAPTER (matching wrangler.jsonc assets.directory = ".")
   ============================================================================ */

const BLOCKED_TOP_LEVEL = new Set([
  'src',
  'migrations',
  'node_modules',
  'dist',
  'server.ts',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'metadata.json',
  'wrangler.jsonc',
  'CLOUDFLARE_SETUP.md',
  'CNAME',
]);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function isBlockedAssetPath(relPath: string): boolean {
  const segments = relPath.split('/').filter(Boolean);
  if (segments.length === 0) return false;
  if (segments.some((seg) => seg.startsWith('.') || seg === '..')) return true;
  if (BLOCKED_TOP_LEVEL.has(segments[0])) return true;
  return false;
}

function createAssetsBinding(): { fetch(request: Request): Promise<Response> } {
  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405 });
      }

      const url = new URL(request.url);
      let decodedPathname: string;
      try {
        decodedPathname = decodeURIComponent(url.pathname);
      } catch {
        return new Response('Bad Request', { status: 400 });
      }

      const relPath = decodedPathname.replace(/^\/+/, '');
      if (isBlockedAssetPath(relPath)) {
        return new Response('Not Found', { status: 404 });
      }

      const candidates: string[] = [];
      if (!relPath) {
        candidates.push('index.html');
      } else if (relPath.endsWith('/')) {
        candidates.push(path.join(relPath, 'index.html'));
      } else {
        candidates.push(relPath);
        candidates.push(relPath + '.html');
        candidates.push(path.join(relPath, 'index.html'));
      }

      for (const candidate of candidates) {
        const normalizedRel = candidate.split(path.sep).join('/');
        if (isBlockedAssetPath(normalizedRel)) continue;

        const fullPath = path.resolve(ROOT_DIR, candidate);
        if (!fullPath.startsWith(ROOT_DIR + path.sep) && fullPath !== ROOT_DIR) {
          continue;
        }

        try {
          const stat = await fsp.stat(fullPath);
          if (!stat.isFile()) continue;

          const ext = path.extname(fullPath).toLowerCase();
          const contentType = MIME_TYPES[ext] || 'application/octet-stream';
          const headers = new Headers({
            'content-type': contentType,
            'cache-control': 'no-cache',
          });

          if (request.method === 'HEAD') {
            return new Response(null, { status: 200, headers });
          }

          const content = await fsp.readFile(fullPath);
          return new Response(new Uint8Array(content), { status: 200, headers });
        } catch {
          // Try next candidate
        }
      }

      return new Response('Not Found', { status: 404 });
    },
  };
}

/* ============================================================================
   CONFIGURE BINDINGS FROM ENVIRONMENT
   ============================================================================ */

const cfAccountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
const cfApiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
const cfD1Id =
  process.env.CLOUDFLARE_D1_DATABASE_ID?.trim() ||
  '2eaf66a2-24b0-43d8-9cbc-e68e3179b1bb';
const cfR2AccessKey = process.env.CLOUDFLARE_R2_ACCESS_KEY_ID?.trim();
const cfR2SecretKey = process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY?.trim();
const cfR2Bucket = process.env.CLOUDFLARE_R2_BUCKET_NAME?.trim() || 'website-media';

const useRemoteD1 = Boolean(cfAccountId && cfApiToken && cfD1Id);
const useRemoteR2 = Boolean(cfAccountId && cfR2AccessKey && cfR2SecretKey && cfR2Bucket);

const DEFAULT_CF_WORKER_URL = 'https://website.imaginarygifts.workers.dev';
const rawWorkerUrl = process.env.CLOUDFLARE_WORKER_URL?.trim();
const cfWorkerUrl =
  rawWorkerUrl === 'local'
    ? ''
    : (rawWorkerUrl || (!useRemoteD1 && !useRemoteR2 ? DEFAULT_CF_WORKER_URL : '')).replace(
        /\/+$/,
        ''
      );

const envBindings: WorkerEnv = {
  DB: useRemoteD1 ? createRemoteD1(cfAccountId!, cfD1Id, cfApiToken!) : createLocalD1(),
  BUCKET: useRemoteR2
    ? createRemoteR2(cfAccountId!, cfR2AccessKey!, cfR2SecretKey!, cfR2Bucket)
    : createLocalR2(),
  ASSETS: createAssetsBinding(),
  SETUP_KEY: process.env.SETUP_KEY,
};

/* ============================================================================
   EXPRESS SERVER BRIDGING HTTP TO CLOUDFLARE WORKER
   ============================================================================ */

const app = express();
app.set('trust proxy', true);

function adaptSetCookieForPreview(rawCookie: string, isHttps: boolean): string {
  let adapted = rawCookie;
  if (isHttps) {
    adapted = adapted.replace(/;\s*SameSite=Lax/i, '; SameSite=None');
  } else {
    adapted = adapted.replace(/;\s*Secure/i, '');
  }
  return adapted;
}

async function sendWebResponse(
  res: express.Response,
  webResponse: Response,
  isHttps: boolean
): Promise<void> {
  res.status(webResponse.status);

  const setCookies =
    typeof webResponse.headers.getSetCookie === 'function'
      ? webResponse.headers.getSetCookie()
      : [];

  webResponse.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      lower === 'set-cookie' ||
      lower === 'transfer-encoding' ||
      lower === 'content-encoding' ||
      lower === 'content-length' ||
      lower === 'connection'
    ) {
      return;
    }
    res.setHeader(key, value);
  });

  if (setCookies.length > 0) {
    res.setHeader(
      'set-cookie',
      setCookies.map((c) => adaptSetCookieForPreview(c, isHttps))
    );
  }

  if (!webResponse.body) {
    res.end();
    return;
  }

  const buffer = Buffer.from(await webResponse.arrayBuffer());
  res.send(buffer);
}

app.use(async (req, res) => {
  try {
    const host = req.headers.host || `localhost:${PORT}`;
    const isLoopbackHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
    const isHttps =
      req.secure ||
      req.headers['x-forwarded-proto'] === 'https' ||
      (!isLoopbackHost && Boolean(process.env.APP_URL?.startsWith('https://')));
    const protocol = isHttps ? 'https' : 'http';
    const fullUrl = `${protocol}://${host}${req.originalUrl}`;

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const v of value) headers.append(key, v);
      } else {
        headers.set(key, value);
      }
    }

    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    let requestBody: BodyInit | undefined;
    if (hasBody) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      requestBody = Buffer.concat(chunks);
    }

    // Optional: proxy /api/* and /media/* directly to an existing deployed Cloudflare Worker
    if (
      cfWorkerUrl &&
      (req.path.startsWith('/api/') || req.path.startsWith('/media/'))
    ) {
      const targetUrl = `${cfWorkerUrl}${req.originalUrl}`;
      headers.delete('host');
      headers.delete('connection');
      headers.delete('content-length');
      headers.delete('accept-encoding');
      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers,
        body: requestBody,
        redirect: 'manual',
      });
      await sendWebResponse(res, upstream, isHttps);
      return;
    }

    const webRequest = new Request(fullUrl, {
      method: req.method,
      headers,
      body: requestBody,
    });

    const webResponse = await worker.fetch(webRequest, envBindings);
    await sendWebResponse(res, webResponse, isHttps);
  } catch (error) {
    console.error('Server error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error.' });
    }
  }
});

// Keep stream reference used only if needed by future extensions
void Readable;

const server = app.listen(PORT, HOST, () => {
  const mode = cfWorkerUrl
    ? `Worker proxy (${cfWorkerUrl})`
    : `D1=${useRemoteD1 ? 'Cloudflare D1' : 'Local SQLite'}, R2=${
        useRemoteR2 ? 'Cloudflare R2' : 'Local FS'
      }`;
  console.log(`Imaginary Gifts server listening on http://${HOST}:${PORT} [${mode}]`);
});

server.on('error', (err) => {
  console.error('Server listen error:', err);
  process.exit(1);
});

function shutdown(signal: string) {
  console.log(`Received ${signal}, shutting down server...`);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
