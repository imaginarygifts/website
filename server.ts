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
import {
  buildStorefrontChatMeta,
  generateAdminAiCopy,
  generateStorefrontChatReply,
  normalizeStorefrontSnapshot,
  type AiGenerateRequest,
  type StorefrontChatRequest,
  type StorefrontSnapshot,
} from './src/ai-service.js';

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
  SHIPROCKET_EMAIL?: string;
  SHIPROCKET_PASSWORD?: string;
  SHIPROCKET_WEBHOOK_SECRET?: string;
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
  SHIPROCKET_EMAIL: process.env.SHIPROCKET_EMAIL,
  SHIPROCKET_PASSWORD: process.env.SHIPROCKET_PASSWORD,
  SHIPROCKET_WEBHOOK_SECRET: process.env.SHIPROCKET_WEBHOOK_SECRET,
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

function extractCookieValue(cookieHeader: string, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) {
      return trimmed.slice(name.length + 1);
    }
  }
  return null;
}

function isBlogUploadRequest(req: express.Request, requestBody: BodyInit | undefined): boolean {
  if (req.path !== '/api/uploads') return false;
  const keyParam = typeof req.query.key === 'string' ? req.query.key : '';
  const prefixParam = typeof req.query.prefix === 'string' ? req.query.prefix : '';
  if (keyParam.startsWith('blogs/') || prefixParam.startsWith('blogs/')) {
    return true;
  }
  if (Buffer.isBuffer(requestBody)) {
    const head = requestBody.subarray(0, 4096).toString('utf-8');
    if (/name="key"[\s\S]{0,60}blogs\/(admin|customer)-media\//.test(head)) {
      return true;
    }
  }
  return false;
}

async function shouldFallbackBlogProxy(
  req: express.Request,
  requestBody: BodyInit | undefined,
  upstream: Response
): Promise<boolean> {
  const isBlogsApi = req.path === '/api/blogs' || req.path.startsWith('/api/blogs/');
  if (isBlogsApi) {
    if (upstream.status === 405) return true;
    if (upstream.status === 404) {
      const previewText = await upstream.clone().text().catch(() => '');
      try {
        const parsed = JSON.parse(previewText) as { error?: string };
        // A deployed Worker returns JSON {"error":"Blog not found."} for a missing slug
        if (parsed?.error === 'Blog not found.' || parsed?.error === 'Blog post not found.') {
          return false;
        }
      } catch {
        // Empty or non-JSON 404 means the remote Worker does not have /api/blogs yet
      }
      return true;
    }
    return false;
  }

  const isBlogCollection =
    req.path === '/api/data/blogs' ||
    req.path.startsWith('/api/data/blogs/') ||
    req.path === '/api/data/blogComments' ||
    req.path.startsWith('/api/data/blogComments/');
  if (isBlogCollection) {
    if (upstream.status === 403) return true;
    if (upstream.status === 404) {
      const previewText = await upstream.clone().text().catch(() => '');
      try {
        const parsed = JSON.parse(previewText) as { error?: string };
        if (parsed?.error === 'Not found.') return false;
      } catch {
        return true;
      }
    }
    return false;
  }

  if (isBlogUploadRequest(req, requestBody)) {
    return upstream.status === 403 || upstream.status === 404;
  }

  if (req.path.startsWith('/media/blogs/')) {
    return upstream.status === 404 || upstream.status === 403;
  }

  if (req.path.startsWith('/api/shiprocket/')) {
    return upstream.status === 404 || upstream.status === 405;
  }

  return false;
}

async function hydrateRemoteOrdersIntoLocalDb(
  workerBaseUrl: string,
  incomingCookieHeader: string,
  dbBinding: D1DatabaseBinding,
  singleOrderId?: string
): Promise<void> {
  if (!incomingCookieHeader) return;
  try {
    const endpoint = singleOrderId
      ? `${workerBaseUrl}/api/data/orders/${encodeURIComponent(singleOrderId)}`
      : `${workerBaseUrl}/api/data/orders?orderBy=createdAt&orderDirection=desc&limit=100`;

    const resp = await fetch(endpoint, {
      method: 'GET',
      headers: {
        cookie: incomingCookieHeader,
        'x-requested-with': 'XMLHttpRequest',
      },
    });
    if (!resp.ok) return;
    const data = (await resp.json().catch(() => null)) as
      | { items?: Array<Record<string, unknown>>; id?: string }
      | null;
    if (!data) return;

    const list: Array<Record<string, unknown>> = singleOrderId
      ? (data.id ? [data as Record<string, unknown>] : [])
      : Array.isArray(data.items)
        ? data.items
        : [];

    for (const item of list) {
      const docId = String(item.id || '').trim();
      if (!docId) continue;
      const copy = { ...item };
      delete copy.id;
      const createdAt = String(copy.createdAt || new Date().toISOString());
      const updatedAt = String(copy.updatedAt || createdAt);
      await dbBinding
        .prepare(
          `INSERT INTO documents (collection, id, data, created_at, updated_at)
           VALUES ('orders', ?, ?, ?, ?)
           ON CONFLICT(collection, id) DO UPDATE SET
             data = excluded.data,
             updated_at = excluded.updated_at`
        )
        .bind(docId, JSON.stringify(copy), createdAt, updatedAt)
        .run();
    }
  } catch (err) {
    console.warn('Could not hydrate remote orders for Shiprocket fallback:', err);
  }
}

async function persistUpdatedOrderToRemoteWorker(
  workerBaseUrl: string,
  incomingCookieHeader: string,
  order: Record<string, unknown>
): Promise<void> {
  if (!incomingCookieHeader) return;
  const docId = String(order.id || '').trim();
  if (!docId) return;
  const copy = { ...order };
  delete copy.id;
  try {
    await fetch(`${workerBaseUrl}/api/data/orders/${encodeURIComponent(docId)}`, {
      method: 'PATCH',
      headers: {
        cookie: incomingCookieHeader,
        'content-type': 'application/json',
        'x-requested-with': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        orderStatus: copy.orderStatus,
        shiprocket: copy.shiprocket,
        updatedAt: copy.updatedAt,
      }),
    });
  } catch (err) {
    console.warn('Could not sync Shiprocket update back to remote Worker:', err);
  }
}

async function syncRemoteAdminSessionToLocalDb(
  workerBaseUrl: string,
  incomingCookieHeader: string,
  dbBinding: D1DatabaseBinding
): Promise<void> {
  const sessionToken = extractCookieValue(incomingCookieHeader, 'session');
  if (!sessionToken) return;

  try {
    const meRes = await fetch(`${workerBaseUrl}/api/auth/me`, {
      method: 'GET',
      headers: {
        cookie: incomingCookieHeader,
        'x-requested-with': 'XMLHttpRequest',
      },
    });
    const meData = (await meRes.json().catch(() => null)) as {
      user?: { id?: string; uid?: string; email?: string; username?: string; role?: string } | null;
    } | null;

    const user = meRes.ok ? meData?.user : null;
    const adminId = user?.id || user?.uid;

    if (!adminId) {
      await dbBinding.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionToken).run();
      return;
    }

    const email = String(user?.email || `${adminId}@admin.local`).toLowerCase();
    const username = String(user?.username || email.split('@')[0] || adminId);
    const role = String(user?.role || 'admin');
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const existingAdmin = await dbBinding
      .prepare('SELECT id FROM admins WHERE id = ?')
      .bind(adminId)
      .first();

    if (!existingAdmin) {
      await dbBinding
        .prepare('DELETE FROM admins WHERE (email = ? OR username = ?) AND id != ?')
        .bind(email, username, adminId)
        .run();
      await dbBinding
        .prepare(
          `INSERT INTO admins (id, email, username, password_hash, role, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(adminId, email, username, 'remote-session-only', role, nowIso)
        .run();
    }

    await dbBinding
      .prepare(
        `INSERT INTO sessions (id, admin_id, expires_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           admin_id = excluded.admin_id,
           expires_at = excluded.expires_at`
      )
      .bind(sessionToken, adminId, expiresIso)
      .run();
  } catch (err) {
    console.warn('Could not sync remote admin session for local preview fallback:', err);
  }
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
      let totalBytes = 0;
      const maxBytes = req.path === '/api/ai/generate' ? 8 * 1024 * 1024 : 32 * 1024 * 1024;
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > maxBytes) {
          res.status(413).json({ error: 'Request payload is too large.' });
          return;
        }
        chunks.push(buf);
      }
      requestBody = Buffer.concat(chunks);
    }

    // Server-side Gemini AI route (admin-only, uses process.env.GEMINI_API_KEY)
    if (req.path === '/api/ai/generate') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }

      const xrw = headers.get('x-requested-with');
      const originHeader = headers.get('origin');
      const expectedOrigin = `${protocol}://${host}`;
      if (!xrw && originHeader && originHeader !== expectedOrigin) {
        res.status(403).json({ error: 'Cross-origin request blocked.' });
        return;
      }

      const cookieHeader = headers.get('cookie') || '';
      const sessionToken = extractCookieValue(cookieHeader, 'session');
      let isAdmin = false;

      if (sessionToken) {
        if (cfWorkerUrl) {
          try {
            const meRes = await fetch(`${cfWorkerUrl}/api/auth/me`, {
              method: 'GET',
              headers: {
                cookie: cookieHeader,
                'x-requested-with': 'XMLHttpRequest',
              },
            });
            const meData = (await meRes.json().catch(() => null)) as {
              user?: { id?: string; uid?: string } | null;
            } | null;
            if (meRes.ok && (meData?.user?.id || meData?.user?.uid)) {
              isAdmin = true;
            }
          } catch {
            // Fall through to local DB session check
          }
        }
        if (!isAdmin) {
          const localRow = await envBindings.DB.prepare(
            `SELECT a.id FROM sessions s JOIN admins a ON a.id = s.admin_id WHERE s.id = ? AND s.expires_at > ?`
          )
            .bind(sessionToken, new Date().toISOString())
            .first();
          if (localRow?.id) {
            isAdmin = true;
          }
        }
      }

      if (!isAdmin) {
        res.status(401).json({ error: 'Admin authentication required.' });
        return;
      }

      let payload: AiGenerateRequest;
      try {
        const text = Buffer.isBuffer(requestBody) ? requestBody.toString('utf-8') : '';
        payload = JSON.parse(text || '{}') as AiGenerateRequest;
      } catch {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }

      try {
        const result = await generateAdminAiCopy(payload);
        res.setHeader('cache-control', 'no-store');
        res.status(200).json(result);
      } catch (aiError: unknown) {
        const err = aiError as Error & { status?: number };
        const status = Number.isInteger(err?.status) ? err.status! : 500;
        res.setHeader('cache-control', 'no-store');
        res.status(status).json({ error: err?.message || 'AI generation failed.' });
      }
      return;
    }

    // Public Storefront AI Shopping Assistant endpoints (dynamic store-aware Gemini chat)
    if (req.path === '/api/ai/chat/meta') {
      if (req.method !== 'GET') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      try {
        const snapshot = await loadCachedStorefrontSnapshot();
        res.setHeader('cache-control', 'public, max-age=60');
        res.status(200).json(buildStorefrontChatMeta(snapshot));
      } catch (err) {
        console.error('Chat meta error:', err);
        res.status(500).json({ error: 'Could not load assistant details.' });
      }
      return;
    }

    if (req.path === '/api/ai/chat') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }

      const clientIp =
        String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || 'unknown')
          .split(',')[0]
          .trim() || 'unknown';
      if (!checkChatRateLimit(clientIp)) {
        res.setHeader('cache-control', 'no-store');
        res.status(429).json({
          error: 'You have sent too many messages in a short time. Please wait a couple of minutes and try again.',
        });
        return;
      }

      let chatPayload: StorefrontChatRequest;
      try {
        const text = Buffer.isBuffer(requestBody) ? requestBody.toString('utf-8') : '';
        chatPayload = JSON.parse(text || '{}') as StorefrontChatRequest;
      } catch {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }

      try {
        const snapshot = await loadCachedStorefrontSnapshot();
        const chatReply = await generateStorefrontChatReply(chatPayload, snapshot);
        res.setHeader('cache-control', 'no-store');
        res.status(200).json(chatReply);
      } catch (aiError: unknown) {
        const err = aiError as Error & { status?: number };
        const status = Number.isInteger(err?.status) ? err.status! : 500;
        res.setHeader('cache-control', 'no-store');
        res.status(status).json({ error: err?.message || 'Assistant is temporarily unavailable.' });
      }
      return;
    }

    // Optional: proxy /api/* and /media/* directly to an existing deployed Cloudflare Worker
    // (keep /api/og-image local so WhatsApp OG image proxy works immediately before Worker redeploy)
    if (
      cfWorkerUrl &&
      req.path !== '/api/og-image' &&
      (req.path.startsWith('/api/') || req.path.startsWith('/media/'))
    ) {
      const targetUrl = `${cfWorkerUrl}${req.originalUrl}`;
      const proxyHeaders = new Headers(headers);
      proxyHeaders.delete('host');
      proxyHeaders.delete('connection');
      proxyHeaders.delete('content-length');
      proxyHeaders.delete('accept-encoding');
      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers: proxyHeaders,
        body: requestBody,
        redirect: 'manual',
      });

      const useLocalFallback = await shouldFallbackBlogProxy(req, requestBody, upstream);
      if (!useLocalFallback) {
        await sendWebResponse(res, upstream, isHttps);
        return;
      }

      // Remote Cloudflare Worker does not have blog or Shiprocket endpoints deployed yet;
      // verify any admin session against the remote Worker and serve via local Worker.
      const cookieHeader = headers.get('cookie') || '';
      if (cookieHeader) {
        await syncRemoteAdminSessionToLocalDb(cfWorkerUrl, cookieHeader, envBindings.DB);
      }

      if (
        req.path === '/api/shiprocket/orders/sync' ||
        req.path === '/api/shiprocket/orders/refresh'
      ) {
        let parsedBody: { orderId?: string } = {};
        try {
          if (Buffer.isBuffer(requestBody)) {
            parsedBody = JSON.parse(requestBody.toString('utf-8') || '{}') as { orderId?: string };
          }
        } catch {
          parsedBody = {};
        }
        await hydrateRemoteOrdersIntoLocalDb(
          cfWorkerUrl,
          cookieHeader,
          envBindings.DB,
          parsedBody.orderId
        );

        const localReq = new Request(fullUrl, {
          method: req.method,
          headers,
          body: requestBody,
        });
        const localRes = await worker.fetch(localReq, envBindings);

        if (localRes.ok) {
          const payload = (await localRes.clone().json().catch(() => null)) as {
            order?: Record<string, unknown>;
            results?: Array<{ updated?: boolean; order?: Record<string, unknown> }>;
          } | null;

          if (payload?.order && typeof payload.order === 'object') {
            await persistUpdatedOrderToRemoteWorker(cfWorkerUrl, cookieHeader, payload.order);
          } else if (Array.isArray(payload?.results)) {
            for (const item of payload.results) {
              if (item?.updated && item.order) {
                await persistUpdatedOrderToRemoteWorker(cfWorkerUrl, cookieHeader, item.order);
              }
            }
          }
        }

        await sendWebResponse(res, localRes, isHttps);
        return;
      }
    }

    // When proxying APIs to a live Cloudflare Worker, hydrate public catalog & SEO docs
    // (cached 60s) so server-side OG/WhatsApp meta tags on preview URLs match live store data.
    if (
      cfWorkerUrl &&
      (req.method === 'GET' || req.method === 'HEAD') &&
      isStorefrontSeoRoute(req.path)
    ) {
      await syncPublicSeoCatalogToLocalDb();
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

let seoSyncExpiresAt = 0;
let seoSyncInFlight: Promise<void> | null = null;

function isStorefrontSeoRoute(pathname: string): boolean {
  const p = (pathname.replace(/\/+$/, '') || '/').toLowerCase();
  if (p === '/' || p === '/index' || p === '/index.html') return true;
  if (p === '/shop' || p === '/shop.html') return true;
  if (p === '/product' || p === '/product.html' || p.startsWith('/product/')) return true;
  if (p.startsWith('/category/')) return true;
  if (p === '/blog' || p === '/blog.html' || p.startsWith('/blog/')) return true;
  return false;
}

async function syncPublicSeoCatalogToLocalDb(): Promise<void> {
  if (!cfWorkerUrl) return;
  const now = Date.now();
  if (now < seoSyncExpiresAt) return;
  if (seoSyncInFlight) return seoSyncInFlight;

  seoSyncInFlight = (async () => {
    try {
      const [gen, seo, cats, tgs, prods] = await Promise.all([
        fetchJsonSafe<Record<string, unknown> | null>(`${cfWorkerUrl}/api/data/settings/general`, null),
        fetchJsonSafe<Record<string, unknown> | null>(`${cfWorkerUrl}/api/data/settings/seo`, null),
        fetchJsonSafe<Array<Record<string, unknown>>>(`${cfWorkerUrl}/api/data/categories?limit=500`, []),
        fetchJsonSafe<Array<Record<string, unknown>>>(`${cfWorkerUrl}/api/data/tags?limit=500`, []),
        fetchJsonSafe<Array<Record<string, unknown>>>(`${cfWorkerUrl}/api/data/products?limit=500`, []),
      ]);

      const nowIso = new Date().toISOString();
      const upsert = async (col: string, id: string, doc: Record<string, unknown>) => {
        if (!id) return;
        await envBindings.DB.prepare(
          `INSERT INTO documents (collection, id, data, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
        )
          .bind(col, id, JSON.stringify(doc), nowIso, nowIso)
          .run();
      };

      if (gen && typeof gen === 'object') await upsert('settings', 'general', gen);
      if (seo && typeof seo === 'object') await upsert('settings', 'seo', seo);
      if (Array.isArray(cats)) {
        for (const c of cats) {
          const cid = String(c?.id || '').trim();
          if (cid) await upsert('categories', cid, c);
        }
      }
      if (Array.isArray(tgs)) {
        for (const t of tgs) {
          const tid = String(t?.id || '').trim();
          if (tid) await upsert('tags', tid, t);
        }
      }
      if (Array.isArray(prods)) {
        for (const p of prods) {
          const pid = String(p?.id || '').trim();
          if (pid) await upsert('products', pid, p);
        }
      }

      seoSyncExpiresAt = Date.now() + 60_000;
    } catch {
      seoSyncExpiresAt = Date.now() + 10_000;
    } finally {
      seoSyncInFlight = null;
    }
  })();

  return seoSyncInFlight;
}

// Keep stream reference used only if needed by future extensions
void Readable;

/* ============================================================================
   LIVE STOREFRONT SNAPSHOT CACHE & PUBLIC CHAT RATE LIMITER
   ============================================================================ */

let cachedStoreSnapshot: { data: StorefrontSnapshot; expiresAt: number } | null = null;
const chatRateBuckets = new Map<string, number[]>();
const CHAT_RATE_WINDOW_MS = 5 * 60 * 1000;
const CHAT_RATE_MAX_REQUESTS = 20;

function checkChatRateLimit(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - CHAT_RATE_WINDOW_MS;
  const recent = (chatRateBuckets.get(ip) || []).filter((ts) => ts > cutoff);
  if (recent.length >= CHAT_RATE_MAX_REQUESTS) {
    chatRateBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  chatRateBuckets.set(ip, recent);
  if (chatRateBuckets.size > 2000) {
    for (const [key, list] of chatRateBuckets.entries()) {
      const kept = list.filter((ts) => ts > cutoff);
      if (kept.length === 0) chatRateBuckets.delete(key);
      else chatRateBuckets.set(key, kept);
    }
  }
  return true;
}

async function fetchJsonSafe<T>(url: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(url, {
      headers: { 'x-requested-with': 'XMLHttpRequest' },
    });
    if (!res.ok) return fallback;
    return (await res.json()) as T;
  } catch {
    return fallback;
  }
}

async function loadCachedStorefrontSnapshot(): Promise<StorefrontSnapshot> {
  const now = Date.now();
  if (cachedStoreSnapshot && cachedStoreSnapshot.expiresAt > now) {
    return cachedStoreSnapshot.data;
  }

  let generalSettings: Record<string, unknown> | null = null;
  let seoSettings: Record<string, unknown> | null = null;
  let categories: Array<Record<string, unknown>> = [];
  let tags: Array<Record<string, unknown>> = [];
  let products: Array<Record<string, unknown>> = [];

  if (cfWorkerUrl) {
    const [gen, seo, cats, tgs, prods] = await Promise.all([
      fetchJsonSafe<Record<string, unknown> | null>(`${cfWorkerUrl}/api/data/settings/general`, null),
      fetchJsonSafe<Record<string, unknown> | null>(`${cfWorkerUrl}/api/data/settings/seo`, null),
      fetchJsonSafe<Array<Record<string, unknown>>>(`${cfWorkerUrl}/api/data/categories?limit=200`, []),
      fetchJsonSafe<Array<Record<string, unknown>>>(`${cfWorkerUrl}/api/data/tags?limit=200`, []),
      fetchJsonSafe<Array<Record<string, unknown>>>(`${cfWorkerUrl}/api/data/products?limit=250`, []),
    ]);
    generalSettings = gen;
    seoSettings = seo;
    categories = Array.isArray(cats) ? cats : [];
    tags = Array.isArray(tgs) ? tgs : [];
    products = Array.isArray(prods) ? prods : [];
  } else {
    const readCol = async (col: string, lim: number): Promise<Array<Record<string, unknown>>> => {
      const res = await envBindings.DB.prepare(
        `SELECT id, data FROM documents WHERE collection = ? ORDER BY updated_at DESC LIMIT ?`
      )
        .bind(col, lim)
        .all();
      const items: Array<Record<string, unknown>> = [];
      for (const row of res.results || []) {
        try {
          const parsed = JSON.parse(String(row.data || '{}')) as Record<string, unknown>;
          items.push({ ...parsed, id: String(row.id || '') });
        } catch {
          // ignore malformed document
        }
      }
      return items;
    };

    const readOne = async (col: string, docId: string): Promise<Record<string, unknown> | null> => {
      const row = await envBindings.DB.prepare(
        `SELECT data FROM documents WHERE collection = ? AND id = ?`
      )
        .bind(col, docId)
        .first();
      if (!row?.data) return null;
      try {
        return JSON.parse(String(row.data)) as Record<string, unknown>;
      } catch {
        return null;
      }
    };

    [generalSettings, seoSettings, categories, tags, products] = await Promise.all([
      readOne('settings', 'general'),
      readOne('settings', 'seo'),
      readCol('categories', 200),
      readCol('tags', 200),
      readCol('products', 250),
    ]);
  }

  const snapshot = normalizeStorefrontSnapshot({
    generalSettings,
    seoSettings,
    categories,
    tags,
    products,
  });

  cachedStoreSnapshot = {
    data: snapshot,
    expiresAt: now + 60_000,
  };

  return snapshot;
}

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
