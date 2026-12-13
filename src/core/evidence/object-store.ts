import fs from "node:fs/promises";
import path from "node:path";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/** Write-once media storage. Production: S3 / R2 bucket with Object Lock (WORM). */
export interface IObjectStore {
  readonly name: string;
  /** Stores bytes under `key`, verifying SHA-256 end to end. Returns the canonical media URL. */
  put(key: string, bytes: Uint8Array, meta: { sha256Hex: string; contentType: string }): Promise<string>;
  get(mediaUrl: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
}

export class S3ObjectStore implements IObjectStore {
  readonly name = "s3";
  private readonly client: S3Client;
  private readonly sendChecksum: boolean;
  constructor(private readonly bucket: string) {
    const endpoint = process.env.S3_ENDPOINT || undefined;
    // Set S3_SEND_SHA256_CHECKSUM=false only for a store that rejects x-amz-checksum-sha256; the
    // hash is still verified before upload and recorded in the object's metadata.
    this.sendChecksum = (process.env.S3_SEND_SHA256_CHECKSUM ?? "true") === "true";
    this.client = new S3Client({
      endpoint,
      // Cloudflare R2 uses the pseudo-region "auto".
      region: process.env.S3_REGION ?? (endpoint?.includes("r2.cloudflarestorage.com") ? "auto" : "us-east-1"),
      // Only send the checksums we ask for (newer SDKs add CRC32 by default, which some S3-compatible stores reject).
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      forcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? "true") === "true",
      credentials:
        process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
          ? { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY }
          : undefined,
    });
  }
  async put(key: string, bytes: Uint8Array, meta: { sha256Hex: string; contentType: string }) {
    try {
      await this.putOnce(key, bytes, meta);
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status !== 412) throw err;
      // Already stored by an earlier attempt: fine if it is the same content, refused otherwise.
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      if (head.Metadata?.sha256 !== meta.sha256Hex) throw new Error(`object ${key} already exists with different content`);
    }
    return `s3://${this.bucket}/${key}`;
  }

  private async putOnce(key: string, bytes: Uint8Array, meta: { sha256Hex: string; contentType: string }) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: bytes,
        ContentType: meta.contentType,
        // The store recomputes SHA-256 server-side and rejects the PUT on mismatch.
        ChecksumSHA256: this.sendChecksum ? Buffer.from(meta.sha256Hex, "hex").toString("base64") : undefined,
        // Write-once: refuse to replace an existing object (pairs with bucket lock rules on R2 / Object Lock on S3).
        IfNoneMatch: "*",
        Metadata: { sha256: meta.sha256Hex },
      }),
    );
  }
  async get(mediaUrl: string) {
    const m = /^s3:\/\/([^/]+)\/(.+)$/.exec(mediaUrl);
    if (!m) return null;
    try {
      const out = await this.client.send(new GetObjectCommand({ Bucket: m[1], Key: m[2] }));
      const bytes = await out.Body!.transformToByteArray();
      return { bytes, contentType: out.ContentType ?? "application/octet-stream" };
    } catch (err) {
      if ((err as { name?: string }).name === "NoSuchKey") return null;
      throw err;
    }
  }
}

/** Filesystem store for local development and tests. Refuses to overwrite an existing object. */
export class LocalObjectStore implements IObjectStore {
  readonly name = "local";
  constructor(private readonly dir: string) {}
  private resolve(key: string) {
    const p = path.resolve(this.dir, key);
    if (!p.startsWith(path.resolve(this.dir) + path.sep)) throw new Error("invalid object key");
    return p;
  }
  async put(key: string, bytes: Uint8Array, meta: { sha256Hex: string; contentType: string }) {
    const p = this.resolve(key);
    await fs.mkdir(path.dirname(p), { recursive: true });
    try {
      await fs.writeFile(p, bytes, { flag: "wx" });
      await fs.writeFile(`${p}.meta.json`, JSON.stringify(meta), { flag: "wx" });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const existing = JSON.parse(await fs.readFile(`${p}.meta.json`, "utf8")) as { sha256Hex: string };
      if (existing.sha256Hex !== meta.sha256Hex) throw new Error(`object ${key} already exists with different content`);
    }
    return `local://${key}`;
  }
  async get(mediaUrl: string) {
    if (!mediaUrl.startsWith("local://")) return null;
    const p = this.resolve(mediaUrl.slice("local://".length));
    try {
      const [bytes, meta] = await Promise.all([fs.readFile(p), fs.readFile(`${p}.meta.json`, "utf8")]);
      return { bytes: new Uint8Array(bytes), contentType: (JSON.parse(meta) as { contentType: string }).contentType };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }
}

const g = globalThis as unknown as { __kautionsStore?: IObjectStore };
export function getObjectStore(): IObjectStore {
  if (g.__kautionsStore) return g.__kautionsStore;
  const kind = process.env.OBJECT_STORE ?? "local";
  if (kind === "s3") g.__kautionsStore = new S3ObjectStore(process.env.S3_BUCKET ?? "kautions-evidence");
  else if (kind === "local") {
    if (process.env.NODE_ENV === "production") throw new Error("OBJECT_STORE=local is not allowed in production");
    g.__kautionsStore = new LocalObjectStore(process.env.OBJECT_STORE_LOCAL_DIR ?? ".data/objects");
  } else throw new Error(`OBJECT_STORE=${kind} is not supported`);
  return g.__kautionsStore;
}
