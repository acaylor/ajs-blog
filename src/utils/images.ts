import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, extname, join } from 'node:path';

interface SharpMetadata {
  width?: number;
  height?: number;
  autoOrient?: {
    width?: number;
    height?: number;
  };
}

interface SharpInstance {
  rotate(): SharpInstance;
  metadata(): Promise<SharpMetadata>;
  resize(options: {
    width?: number;
    height?: number;
    fit?: 'inside' | 'cover';
    withoutEnlargement?: boolean;
  }): SharpInstance;
  webp(options: { quality: number }): SharpInstance;
  toFile(filePath: string): Promise<unknown>;
}

type SharpFn = ((input: string, options?: { failOn?: 'none' }) => SharpInstance) & {
  cache(enable: boolean): void;
};

export interface ImageMeta {
  width: number;
  height: number;
}

export interface OptimizedImage {
  src: string;
  width?: number;
  height?: number;
}

export interface OptimizeOptions {
  width: number;
  height: number;
  fit: 'inside' | 'cover';
  quality?: number;
}

interface ThumbJob {
  inputPath: string;
  outRelPath: string;
  options: OptimizeOptions;
}

const THUMB_REGISTRY_KEY = '__ajsBlogThumbJobs';

function getThumbRegistry(): Map<string, ThumbJob> {
  const g = globalThis as Record<string, unknown>;
  let map = g[THUMB_REGISTRY_KEY] as Map<string, ThumbJob> | undefined;
  if (!map) {
    map = new Map<string, ThumbJob>();
    g[THUMB_REGISTRY_KEY] = map;
  }
  return map;
}

let sharpPromise: Promise<SharpFn | null> | null = null;

function loadSharp(): Promise<SharpFn | null> {
  if (!sharpPromise) {
    sharpPromise = (async () => {
      try {
        const req = createRequire(import.meta.url);
        const astroReq = createRequire(req.resolve('astro/package.json'));
        const sharp = astroReq('sharp') as SharpFn;
        sharp.cache(false);
        return sharp;
      } catch {
        return null;
      }
    })();
  }
  return sharpPromise;
}

const metaCache = new Map<string, Promise<ImageMeta | null>>();

function toPublicPath(src: string): string | null {
  if (!src.startsWith('/')) return null;
  return join(process.cwd(), 'public', decodeURIComponent(src));
}

export function getImageMeta(src: string): Promise<ImageMeta | null> {
  const existing = metaCache.get(src);
  if (existing) return existing;

  const task = (async (): Promise<ImageMeta | null> => {
    const filePath = toPublicPath(src);
    if (!filePath) return null;
    const sharp = await loadSharp();
    if (!sharp) return null;
    try {
      const meta = await sharp(filePath, { failOn: 'none' }).metadata();
      const width = meta.autoOrient?.width ?? meta.width;
      const height = meta.autoOrient?.height ?? meta.height;
      return width && height ? { width, height } : null;
    } catch {
      return null;
    }
  })();

  metaCache.set(src, task);
  return task;
}

const RASTER_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function fitDimensions(
  srcW: number,
  srcH: number,
  maxW: number,
  maxH: number,
  fit: 'inside' | 'cover',
): ImageMeta {
  if (fit === 'cover') {
    return { width: Math.min(srcW, maxW), height: Math.min(srcH, maxH) };
  }
  const scale = Math.min(1, maxW / srcW, maxH / srcH);
  return {
    width: Math.max(1, Math.round(srcW * scale)),
    height: Math.max(1, Math.round(srcH * scale)),
  };
}

/**
 * Return a build-time resized WebP variant for raster images in `public/`.
 * In dev mode (or for SVGs/GIFs/external URLs), returns the original `src`
 * with intrinsic dimensions so dev stays instant and never writes to `public/`.
 */
export async function getOptimizedImage(
  src: string,
  options: OptimizeOptions,
): Promise<OptimizedImage> {
  const meta = await getImageMeta(src);
  const inputPath = toPublicPath(src);
  const ext = extname(src).toLowerCase();

  if (!inputPath || !RASTER_EXTS.has(ext)) {
    return { src, width: meta?.width, height: meta?.height };
  }

  const dims = meta
    ? fitDimensions(meta.width, meta.height, options.width, options.height, options.fit)
    : { width: options.width, height: options.height };

  if (import.meta.env.DEV) {
    return { src, width: dims.width, height: dims.height };
  }

  // If Sharp is unavailable, keep the original asset URL rather than emitting
  // /_thumbs/ links that flushOptimizedImages() cannot generate.
  if (!(await loadSharp())) {
    return { src, width: meta?.width, height: meta?.height };
  }

  const quality = options.quality ?? 80;
  let contentHash: string;
  try {
    const bytes = await readFile(inputPath);
    contentHash = createHash('sha256')
      .update(bytes)
      .update(`:${options.width}x${options.height}:${options.fit}:${quality}`)
      .digest('hex')
      .slice(0, 10);
  } catch {
    return { src, width: dims.width, height: dims.height };
  }
  const stem = basename(src, ext).replace(/[^a-zA-Z0-9_-]/g, '-');
  const outRelPath = `_thumbs/${stem}-${contentHash}.webp`;

  getThumbRegistry().set(outRelPath, {
    inputPath,
    outRelPath,
    options: { ...options, quality },
  });

  return { src: `/${outRelPath}`, width: dims.width, height: dims.height };
}

export async function flushOptimizedImages(outDir: string): Promise<void> {
  const registry = getThumbRegistry();
  if (registry.size === 0) return;
  const sharp = await loadSharp();
  if (!sharp) {
    throw new Error(
      `Sharp is unavailable but ${registry.size} optimized image(s) were queued for emission.`,
    );
  }

  await mkdir(join(outDir, '_thumbs'), { recursive: true });
  await Promise.all(
    [...registry.values()].map(async ({ inputPath, outRelPath, options }) => {
      await sharp(inputPath, { failOn: 'none' })
        .rotate()
        .resize({
          width: options.width,
          height: options.height,
          fit: options.fit,
          withoutEnlargement: true,
        })
        .webp({ quality: options.quality ?? 80 })
        .toFile(join(outDir, outRelPath));
    }),
  );
  registry.clear();
}
