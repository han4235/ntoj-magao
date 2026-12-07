import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db, StorageModel, UserModel } from 'hydrooj';

interface RunOptions {
    apply?: boolean;
    maxBytes?: number;
    size?: number;
    quality?: number;
}

function resizeImageToJpeg(srcPath: string, dstPath: string, size: number, quality: number): boolean {
    try {
        execFileSync('convert', [
            `${srcPath}[0]`,
            '-auto-orient',
            '-background', 'white',
            '-alpha', 'remove',
            '-alpha', 'off',
            '-thumbnail', `${size}x${size}^`,
            '-gravity', 'center',
            '-extent', `${size}x${size}`,
            '-strip',
            '-quality', String(quality),
            dstPath,
        ], { stdio: 'pipe', timeout: 30000 });
        if (fs.existsSync(dstPath) && fs.statSync(dstPath).size > 0) return true;
    } catch {
        // fallback to python3 PIL below
    }
    const pyScript = `
import sys
from PIL import Image, ImageOps
src, dst, size, quality = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
img = Image.open(src)
img = ImageOps.exif_transpose(img)
if img.mode in ('RGBA', 'LA', 'P'):
    bg = Image.new('RGB', img.size, (255, 255, 255))
    rgba = img.convert('RGBA')
    bg.paste(rgba, mask=rgba.split()[-1])
    img = bg
else:
    img = img.convert('RGB')
w, h = img.size
side = min(w, h)
left = (w - side) // 2
top = (h - side) // 2
img = img.crop((left, top, left + side, top + side)).resize((size, size), Image.Resampling.LANCZOS)
img.save(dst, format='JPEG', quality=quality, optimize=True)
`;
    try {
        execFileSync('python3', ['-c', pyScript, srcPath, dstPath, String(size), String(quality)], {
            stdio: 'pipe',
            timeout: 30000,
        });
        return fs.existsSync(dstPath) && fs.statSync(dstPath).size > 0;
    } catch {
        return false;
    }
}

export async function run(args: RunOptions = {}) {
    const apply = Boolean(args.apply);
    const maxBytes = Number(args.maxBytes) || 32 * 1024;
    const size = Number(args.size) || 256;
    const quality = Number(args.quality) || 85;

    const users = await db.collection('user').find({
        avatar: { $regex: '^url:/file/' },
    }).project<{ _id: number; uname: string; avatar: string }>({
        _id: 1, uname: 1, avatar: 1,
    }).toArray();

    const summary = {
        mode: apply ? 'APPLY' : 'DRY_RUN',
        scanned: users.length,
        missingFixed: 0,
        compressed: 0,
        alreadySmall: 0,
        skippedOrFailed: 0,
        savedBytes: 0,
        details: [] as Array<Record<string, unknown>>,
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hydro-avatar-opt-'));
    try {
        for (const u of users) {
            const rawUrl = (u.avatar || '').replace(/^url:/, '');
            const cleanPath = rawUrl.split('?')[0];
            const m = /^\/file\/(\d+)\/([^/]+)$/.exec(cleanPath);
            if (!m) continue;
            const target = `user/${m[1]}/${m[2]}`;
            // eslint-disable-next-line no-await-in-loop
            const meta = await StorageModel.getMeta(target).catch(() => null);
            if (!meta) {
                summary.missingFixed += 1;
                summary.details.push({ uid: u._id, uname: u.uname, action: 'reset_missing', avatar: u.avatar });
                if (apply) {
                    // eslint-disable-next-line no-await-in-loop
                    await UserModel.setById(u._id, { avatar: '' });
                }
                continue;
            }
            const origSize = Number(meta.size) || 0;
            if (origSize <= maxBytes) {
                summary.alreadySmall += 1;
                continue;
            }
            if (!apply) {
                summary.compressed += 1;
                summary.details.push({ uid: u._id, uname: u.uname, action: 'would_compress', origBytes: origSize, target });
                continue;
            }
            const srcFile = path.join(tmpDir, `${u._id}-src${path.extname(m[2]) || '.png'}`);
            const dstFile = path.join(tmpDir, `${u._id}-dst.jpg`);
            // eslint-disable-next-line no-await-in-loop
            const stream = await StorageModel.get(target);
            // eslint-disable-next-line no-await-in-loop
            await new Promise<void>((resolve, reject) => {
                const ws = fs.createWriteStream(srcFile);
                stream.pipe(ws);
                ws.on('finish', () => resolve());
                ws.on('error', reject);
                stream.on('error', reject);
            });
            const ok = resizeImageToJpeg(srcFile, dstFile, size, quality);
            if (!ok) {
                summary.skippedOrFailed += 1;
                summary.details.push({ uid: u._id, uname: u.uname, action: 'resize_failed', origBytes: origSize, target });
                continue;
            }
            const newSize = fs.statSync(dstFile).size;
            const newTarget = `user/${u._id}/.avatar.jpg`;
            // eslint-disable-next-line no-await-in-loop
            await StorageModel.put(newTarget, dstFile, u._id);
            const newAvatar = `url:/file/${u._id}/.avatar.jpg?v=${Date.now()}`;
            // eslint-disable-next-line no-await-in-loop
            await UserModel.setById(u._id, { avatar: newAvatar });
            summary.compressed += 1;
            summary.savedBytes += Math.max(0, origSize - newSize);
            summary.details.push({
                uid: u._id,
                uname: u.uname,
                action: 'compressed',
                origBytes: origSize,
                newBytes: newSize,
                newAvatar,
            });
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    console.log(JSON.stringify(summary, null, 2));
    return summary;
}
