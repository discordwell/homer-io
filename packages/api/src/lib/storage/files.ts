import { createHmac, timingSafeEqual } from 'crypto';
import { mkdir, readFile, rename, writeFile } from 'fs/promises';
import { dirname, extname, resolve, sep } from 'path';
import { buffer } from 'stream/consumers';
import { Client } from 'minio';
import { config } from '../../config.js';
import { NotFoundError } from '../errors.js';

/**
 * Photos, signatures and manifests. A stored file is known by its path,
 * `/bucket/tenant/...`; people open it with `fileLink(path)`.
 */
interface FileStore {
  put(bucket: string, key: string, data: Buffer, contentType: string): Promise<void>;
  get(bucket: string, key: string): Promise<Buffer>;
}

const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.heic': 'image/heic', '.pdf': 'application/pdf',
};

function folderStore(root: string): FileStore {
  const place = (bucket: string, key: string) => {
    const file = resolve(root, bucket, key);
    if (!file.startsWith(resolve(root) + sep)) throw new NotFoundError('File not found');
    return file;
  };
  return {
    async put(bucket, key, data) {
      const file = place(bucket, key);
      await mkdir(dirname(file), { recursive: true });
      const half = `${file}.${process.pid}.${Date.now()}`;
      await writeFile(half, data);
      await rename(half, file);
    },
    get: (bucket, key) => readFile(place(bucket, key)),
  };
}

function minioStore(options: NonNullable<typeof config.files.minio>): FileStore {
  const client = new Client({
    endPoint: options.endpoint, port: options.port, useSSL: config.nodeEnv === 'production',
    accessKey: options.accessKey, secretKey: options.secretKey,
  });
  return {
    async put(bucket, key, data, contentType) {
      if (!(await client.bucketExists(bucket))) await client.makeBucket(bucket);
      await client.putObject(bucket, key, data, data.length, { 'Content-Type': contentType });
    },
    get: async (bucket, key) => buffer(await client.getObject(bucket, key)),
  };
}

let store: FileStore | undefined;
const files = () => (store ??= config.files.minio ? minioStore(config.files.minio) : folderStore(config.files.dir));

/** Stores a file and returns its path. The same key again replaces the file. */
export async function uploadFile(key: string, data: Buffer, contentType: string, bucket: string): Promise<string> {
  await files().put(bucket, key, data, contentType);
  return `/${bucket}/${key}`;
}

const DAY = 86_400;

function signature(path: string, until: number): Buffer {
  return createHmac('sha256', config.jwt.secret).update(`file\n${path}\n${until}`).digest();
}

/**
 * An address under which a browser, an e-mail or a customer's phone can open a
 * stored file. The link is the permission, so give it only to someone who may
 * see the file. It works for `days` days.
 */
export function fileLink(path: string, days = 2): string {
  if (!path.startsWith('/')) return path;
  // Rounded to a day, so that the same photo keeps one address and stays cached.
  const until = (Math.ceil(Date.now() / 1000 / DAY) + days) * DAY;
  return `/api/files${path}?until=${until}&sig=${signature(path, until).toString('base64url')}`;
}

/** The file behind a link, or NotFoundError when the link is wrong or too old. */
export async function openFileLink(path: string, until: number, sig: string): Promise<{ data: Buffer; contentType: string }> {
  const given = Buffer.from(sig, 'base64url');
  const right = signature(path, until);
  if (given.length !== right.length || !timingSafeEqual(given, right) || until * 1000 < Date.now()) {
    throw new NotFoundError('File not found');
  }
  const [, bucket, ...rest] = path.split('/');
  try {
    return {
      data: await files().get(bucket, rest.join('/')),
      contentType: TYPES[extname(path)] ?? 'application/octet-stream',
    };
  } catch (err) {
    if (['ENOENT', 'NoSuchKey'].includes((err as { code?: string }).code ?? '')) throw new NotFoundError('File not found');
    throw err;
  }
}
