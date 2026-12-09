import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db } from 'hydrooj';

interface RunOptions {
    apply?: boolean;
    force?: boolean;
    maxWidth?: number;
    quality?: number;
    thumbWidth?: number;
    thumbQuality?: number;
    backupPath?: string;
}

interface BannerDoc {
    _id: string;
    domainId: string;
    bannerId: string;
    hasImage?: boolean;
    imageDataUrl?: string;
    imageMime?: string;
    imageExt?: string;
    hasThumb?: boolean;
    thumbDataUrl?: string;
    thumbMime?: string;
    thumbExt?: string;
    updatedAt?: Date;
}

const MIME_BY_EXT: Record<string, string> = {
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
};

function parseDataUrl(dataUrl: string): { ext: string; mime: string; buf: Buffer } | null {
    const match = /^data:image\/(webp|jpeg|jpg|png);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || '').trim());
    if (!match) return null;
    const raw = match[1].toLowerCase();
    const ext = raw === 'jpeg' || raw === 'jpg' ? '.jpg' : (raw === 'png' ? '.png' : '.webp');
    const mime = MIME_BY_EXT[ext] || 'image/webp';
    const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (!buf.length) return null;
    return { ext, mime, buf };
}

function hasImageMagickWebp(): boolean {
    try {
        const out = execFileSync('convert', ['-list', 'format'], { stdio: 'pipe', timeout: 10000 }).toString('utf8');
        return /\bWEBP\b.*\brw/i.test(out);
    } catch {
        return false;
    }
}

function convertImage(
    srcPath: string,
    dstPath: string,
    maxWidth: number,
    quality: number,
    useWebp: boolean,
): boolean {
    const args = useWebp
        ? [
            `${srcPath}[0]`,
            '-auto-orient',
            '-resize', `${maxWidth}x${maxWidth}>`,
            '-strip',
            '-quality', String(quality),
            '-define', 'webp:method=5',
            dstPath,
        ]
        : [
            `${srcPath}[0]`,
            '-auto-orient',
            '-resize', `${maxWidth}x${maxWidth}>`,
            '-strip',
            '-interlace', 'Plane',
            '-sampling-factor', '4:2:0',
            '-quality', String(quality),
            dstPath,
        ];
    try {
        execFileSync('convert', args, { stdio: 'pipe', timeout: 30000 });
        return fs.existsSync(dstPath) && fs.statSync(dstPath).size > 0;
    } catch {
        return false;
    }
}

export async function run(args: RunOptions = {}) {
    const apply = Boolean(args.apply);
    const force = Boolean(args.force);
    const maxWidth = Number(args.maxWidth) || 1280;
    const quality = Number(args.quality) || 80;
    const thumbWidth = Number(args.thumbWidth) || 480;
    const thumbQuality = Number(args.thumbQuality) || 75;
    const useWebp = hasImageMagickWebp();
    const targetExt = useWebp ? '.webp' : '.jpg';
    const targetMime = MIME_BY_EXT[targetExt];

    const coll = db.collection('dtoj_diamond_custom_banners');
    const docs = await coll.find({
        hasImage: true,
        imageDataUrl: { $exists: true, $ne: '' },
    }).toArray() as unknown as BannerDoc[];

    if (args.backupPath) {
        fs.mkdirSync(path.dirname(args.backupPath), { recursive: true });
        fs.writeFileSync(args.backupPath, JSON.stringify(docs));
    }

    const summary = {
        mode: apply ? 'APPLY' : 'DRY_RUN',
        format: targetMime,
        scanned: docs.length,
        optimized: 0,
        skipped: 0,
        failed: 0,
        origTotalBytes: 0,
        newMainTotalBytes: 0,
        newThumbTotalBytes: 0,
        savedBytes: 0,
        savedPct: '0.0%',
        backupPath: args.backupPath || null,
        details: [] as Array<Record<string, unknown>>,
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hydro-banner-opt-'));
    try {
        for (const doc of docs) {
            const parsed = parseDataUrl(doc.imageDataUrl || '');
            if (!parsed) {
                summary.failed += 1;
                summary.details.push({ id: doc.bannerId, action: 'invalid_data_url' });
                continue;
            }
            const origBytes = parsed.buf.length;
            summary.origTotalBytes += origBytes;

            const alreadyOptimized = !force
                && parsed.ext === targetExt
                && Boolean(doc.hasThumb)
                && Boolean(doc.thumbDataUrl)
                && origBytes <= 120 * 1024;
            if (alreadyOptimized) {
                const thumbParsed = parseDataUrl(doc.thumbDataUrl || '');
                summary.skipped += 1;
                summary.newMainTotalBytes += origBytes;
                summary.newThumbTotalBytes += thumbParsed ? thumbParsed.buf.length : 0;
                summary.details.push({ id: doc.bannerId, action: 'already_optimized', origBytes });
                continue;
            }

            const safeId = String(doc.bannerId || 'banner').replace(/[^a-z0-9_-]/gi, '_');
            const srcFile = path.join(tmpDir, `${safeId}_src${parsed.ext}`);
            const mainFile = path.join(tmpDir, `${safeId}_main${targetExt}`);
            const thumbFile = path.join(tmpDir, `${safeId}_thumb${targetExt}`);
            fs.writeFileSync(srcFile, parsed.buf);

            const okMain = convertImage(srcFile, mainFile, maxWidth, quality, useWebp);
            const okThumb = convertImage(srcFile, thumbFile, thumbWidth, thumbQuality, useWebp);
            if (!okMain || !okThumb) {
                summary.failed += 1;
                summary.newMainTotalBytes += origBytes;
                summary.details.push({ id: doc.bannerId, action: 'convert_failed', origBytes, okMain, okThumb });
                continue;
            }

            const mainBuf = fs.readFileSync(mainFile);
            const thumbBuf = fs.readFileSync(thumbFile);
            const useNewMain = force || mainBuf.length < origBytes || parsed.ext !== targetExt;
            const finalMainBuf = useNewMain ? mainBuf : parsed.buf;
            const finalMainMime = useNewMain ? targetMime : parsed.mime;
            const finalMainExt = useNewMain ? targetExt : parsed.ext;

            summary.newMainTotalBytes += finalMainBuf.length;
            summary.newThumbTotalBytes += thumbBuf.length;
            summary.optimized += 1;

            if (apply) {
                // eslint-disable-next-line no-await-in-loop
                await coll.updateOne(
                    { _id: doc._id },
                    {
                        $set: {
                            imageDataUrl: `data:${finalMainMime};base64,${finalMainBuf.toString('base64')}`,
                            imageMime: finalMainMime,
                            imageExt: finalMainExt,
                            hasThumb: true,
                            thumbDataUrl: `data:${targetMime};base64,${thumbBuf.toString('base64')}`,
                            thumbMime: targetMime,
                            thumbExt: targetExt,
                            updatedAt: new Date(),
                        },
                    },
                );
            }

            summary.details.push({
                id: doc.bannerId,
                action: apply ? 'optimized' : 'would_optimize',
                origKB: Math.round(origBytes / 1024),
                newMainKB: Math.round(finalMainBuf.length / 1024),
                thumbKB: Math.round(thumbBuf.length / 1024),
                format: finalMainExt,
            });
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    summary.savedBytes = Math.max(0, summary.origTotalBytes - summary.newMainTotalBytes);
    summary.savedPct = summary.origTotalBytes > 0
        ? `${((summary.savedBytes / summary.origTotalBytes) * 100).toFixed(1)}%`
        : '0.0%';

    console.log(JSON.stringify(summary, null, 2));
    return summary;
}
