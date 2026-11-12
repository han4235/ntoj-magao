import { createHash, randomUUID } from 'node:crypto';
import { deflateRawSync, inflateRawSync, inflateSync } from 'node:zlib';
import { ScratchProjectValidationError } from './scratchProject';

const BACKDROP = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#ffffff"/></svg>',
);
const SCRATCH_STAGE_WIDTH = 480;
const SCRATCH_STAGE_HEIGHT = 360;
const SCRATCH_LEGACY_SPRITE_MAX_EDGE = 180;
const SCRATCH_CHARACTER_MAX_EDGE = Math.round(SCRATCH_STAGE_HEIGHT * 0.61);
const SCRATCH_PROP_MAX_EDGE = Math.round(SCRATCH_STAGE_HEIGHT * 0.27);
const SCRATCH_ROTATION_STYLES = new Set(['all around', "don't rotate", 'left-right']);

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let value = n;
        for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1;
        table[n] = value >>> 0;
    }
    return table;
})();

function crc32(value: Buffer) {
    let crc = 0xFFFFFFFF;
    for (const byte of value) crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function md5(data: Buffer) {
    return createHash('md5').update(data).digest('hex');
}

function pngSize(png: Buffer) {
    if (png.length < 24 || png.subarray(12, 16).toString() !== 'IHDR') {
        throw new ScratchProjectValidationError('生成的素材不是 PNG。');
    }
    return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

function pngVisibleBounds(png: Buffer) {
    const { width, height } = pngSize(png);
    const full = { left: 0, top: 0, width, height };
    const rowBytes = width * 4;
    const decodedBytes = (rowBytes + 1) * height;
    if (!width || !height || png[24] !== 8 || png[25] !== 6 || png[28] !== 0
        || !Number.isSafeInteger(decodedBytes) || decodedBytes > 64 * 1024 * 1024) return full;

    const imageData: Buffer[] = [];
    for (let offset = 8; offset + 12 <= png.length;) {
        const length = png.readUInt32BE(offset);
        if (length > png.length - offset - 12) return full;
        const type = png.toString('ascii', offset + 4, offset + 8);
        if (type === 'IDAT') imageData.push(png.subarray(offset + 8, offset + 8 + length));
        offset += length + 12;
        if (type === 'IEND') break;
    }
    if (!imageData.length) return full;

    let pixels: Buffer;
    try {
        pixels = inflateSync(Buffer.concat(imageData), { maxOutputLength: decodedBytes });
    } catch {
        return full;
    }
    if (pixels.length !== decodedBytes) return full;

    let left = width;
    let top = height;
    let right = -1;
    let bottom = -1;
    let previous: Buffer | null = null;
    let offset = 0;
    for (let y = 0; y < height; y += 1) {
        const filter = pixels[offset];
        offset += 1;
        const row = pixels.subarray(offset, offset + rowBytes);
        if (filter > 4) return full;
        for (let i = 0; i < rowBytes; i += 1) {
            const a = i >= 4 ? row[i - 4] : 0;
            const b = previous ? previous[i] : 0;
            const c = previous && i >= 4 ? previous[i - 4] : 0;
            let predictor = 0;
            if (filter === 1) predictor = a;
            else if (filter === 2) predictor = b;
            else if (filter === 3) predictor = Math.floor((a + b) / 2);
            else if (filter === 4) {
                const p = a + b - c;
                const pa = Math.abs(p - a);
                const pb = Math.abs(p - b);
                const pc = Math.abs(p - c);
                predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            }
            row[i] = (row[i] + predictor) & 0xFF;
        }
        for (let x = 0; x < width; x += 1) {
            if (row[x * 4 + 3] === 0) continue;
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
        }
        previous = row;
        offset += rowBytes;
    }
    if (right < left || bottom < top) return full;
    return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

function scratchSpriteFitPercent(width: number, height: number, maxEdge = SCRATCH_LEGACY_SPRITE_MAX_EDGE) {
    return Math.max(10, Math.min(100, Math.round((maxEdge / Math.max(width, height)) * 100)));
}

function scratchStageBackdrop(png: Buffer) {
    pngSize(png);
    const encoded = png.toString('base64');
    return Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${SCRATCH_STAGE_WIDTH}" height="${SCRATCH_STAGE_HEIGHT}" viewBox="0 0 ${SCRATCH_STAGE_WIDTH} ${SCRATCH_STAGE_HEIGHT}"><image x="0" y="0" width="${SCRATCH_STAGE_WIDTH}" height="${SCRATCH_STAGE_HEIGHT}" preserveAspectRatio="xMidYMid slice" xlink:href="data:image/png;base64,${encoded}"/></svg>`,
    );
}

function zipStore(files: { name: string, data: Buffer }[]) {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const file of files) {
        const name = Buffer.from(file.name);
        const compressed = deflateRawSync(file.data);
        const crc = crc32(file.data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034B50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(8, 8);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(compressed.length, 18);
        local.writeUInt32LE(file.data.length, 22);
        local.writeUInt16LE(name.length, 26);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014B50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(8, 10);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(compressed.length, 20);
        central.writeUInt32LE(file.data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(offset, 42);
        const localBytes = Buffer.concat([local, name, compressed]);
        locals.push(localBytes);
        centrals.push(Buffer.concat([central, name]));
        offset += localBytes.length;
    }
    const centralDir = Buffer.concat(centrals);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054B50, 0);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, centralDir, eocd]);
}

function findEocd(data: Buffer) {
    const minOffset = Math.max(0, data.length - 22 - 65535);
    for (let offset = data.length - 22; offset >= minOffset; offset--) {
        if (data.readUInt32LE(offset) !== 0x06054B50) continue;
        const commentLength = data.readUInt16LE(offset + 20);
        if (offset + 22 + commentLength === data.length) return offset;
    }
    throw new ScratchProjectValidationError('现有起始项目不是完整的 Scratch 项目。');
}

function unzip(data: Buffer) {
    if (data.length < 22) throw new ScratchProjectValidationError('现有起始项目不是完整的 Scratch 项目。');
    const eocd = findEocd(data);
    const entries = data.readUInt16LE(eocd + 10);
    const centralSize = data.readUInt32LE(eocd + 12);
    const centralOffset = data.readUInt32LE(eocd + 16);
    const files = new Map<string, Buffer>();
    let offset = centralOffset;
    for (let index = 0; index < entries; index++) {
        if (data.readUInt32LE(offset) !== 0x02014B50) {
            throw new ScratchProjectValidationError('现有起始项目的 ZIP 目录损坏。');
        }
        const method = data.readUInt16LE(offset + 10);
        const compressedSize = data.readUInt32LE(offset + 20);
        const nameLength = data.readUInt16LE(offset + 28);
        const extraLength = data.readUInt16LE(offset + 30);
        const commentLength = data.readUInt16LE(offset + 32);
        const localOffset = data.readUInt32LE(offset + 42);
        const name = data.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
        offset += 46 + nameLength + extraLength + commentLength;
        const localNameLength = data.readUInt16LE(localOffset + 26);
        const localExtraLength = data.readUInt16LE(localOffset + 28);
        const bodyOffset = localOffset + 30 + localNameLength + localExtraLength;
        const compressed = data.subarray(bodyOffset, bodyOffset + compressedSize);
        const content = method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed);
        files.set(name, content);
    }
    if (offset !== centralOffset + centralSize) {
        throw new ScratchProjectValidationError('现有起始项目的 ZIP 目录长度异常。');
    }
    return files;
}

function costume(name: string, data: Buffer, format: 'png' | 'svg', centerX: number, centerY: number) {
    const assetId = md5(data);
    return {
        file: { name: `${assetId}.${format}`, data },
        costume: {
            name,
            bitmapResolution: 1,
            dataFormat: format,
            assetId,
            md5ext: `${assetId}.${format}`,
            rotationCenterX: centerX,
            rotationCenterY: centerY,
        },
    };
}

function blankTarget(extra: Record<string, unknown>) {
    return {
        variables: {},
        lists: {},
        broadcasts: {},
        blocks: {},
        comments: {},
        sounds: [],
        volume: 100,
        ...extra,
    };
}

function uniqueName(base: string, used: Set<string>) {
    const clean = base.replace(/\s+/g, ' ').trim().slice(0, 20) || '素材';
    let name = clean;
    let index = 2;
    while (used.has(name)) {
        name = `${clean}-${index}`.slice(-20);
        index += 1;
    }
    return name;
}

function projectBuffer(files: Map<string, Buffer>) {
    const list = [...files.entries()].map(([name, data]) => ({ name, data }));
    const json = list.findIndex((item) => item.name === 'project.json');
    if (json > 0) {
        const [item] = list.splice(json, 1);
        list.unshift(item);
    }
    return zipStore(list);
}

const SCRATCH_MEDIA_FILE = /^[a-f0-9]{32}\.(?:bmp|gif|jpeg|jpg|mp3|png|svg|wav)$/i;

/** Remove media files that no target costume or sound in the Scratch project references. */
export function cleanUnreferencedScratchProjectFiles(data: Buffer) {
    const files = unzip(data);
    const raw = files.get('project.json');
    if (!raw) throw new ScratchProjectValidationError('起始项目缺少 project.json。');
    let project: any;
    try {
        project = JSON.parse(raw.toString('utf8'));
    } catch {
        throw new ScratchProjectValidationError('起始项目的 project.json 不是有效 JSON。');
    }
    if (!Array.isArray(project?.targets)) throw new ScratchProjectValidationError('起始项目的角色数据无法读取。');

    const referenced = new Set<string>();
    for (const target of project.targets) {
        for (const property of ['costumes', 'sounds']) {
            for (const item of Array.isArray(target?.[property]) ? target[property] : []) {
                const filename = typeof item?.md5ext === 'string'
                    ? item.md5ext
                    : item?.assetId && item?.dataFormat ? `${item.assetId}.${item.dataFormat}` : '';
                if (SCRATCH_MEDIA_FILE.test(filename)) referenced.add(filename.toLowerCase());
            }
        }
    }

    const removedFiles: string[] = [];
    for (const [filename] of files) {
        if (!SCRATCH_MEDIA_FILE.test(filename) || referenced.has(filename.toLowerCase())) continue;
        files.delete(filename);
        removedFiles.push(filename);
    }
    if (!removedFiles.length) {
        return { data, removedFiles, projectBytes: data.length, cleanedBytes: data.length, reclaimedBytes: 0 };
    }
    const cleaned = projectBuffer(files);
    return {
        data: cleaned,
        removedFiles,
        projectBytes: data.length,
        cleanedBytes: cleaned.length,
        reclaimedBytes: Math.max(0, data.length - cleaned.length),
    };
}

function createEmptyProject(files: Map<string, Buffer>) {
    const backdrop = costume('背景1', BACKDROP, 'svg', 240, 180);
    const project = {
        targets: [
            blankTarget({
                isStage: true,
                id: randomUUID(),
                name: 'Stage',
                currentCostume: 0,
                costumes: [backdrop.costume],
                layerOrder: 0,
                tempo: 60,
                videoTransparency: 50,
                videoState: 'on',
                textToSpeechLanguage: null,
            }),
        ],
        monitors: [],
        extensions: [],
        meta: { semver: '3.0.0', vm: '0.2.0', agent: 'mahao' },
    };
    files.set(backdrop.file.name, backdrop.file.data);
    return project;
}

function readOrCreateProject(existing: Buffer | null) {
    const files = existing ? unzip(existing) : new Map<string, Buffer>();
    const raw = files.get('project.json');
    let project: any;
    if (raw) {
        try {
            project = JSON.parse(raw.toString('utf8'));
        } catch {
            throw new ScratchProjectValidationError('现有起始项目的 project.json 不是有效 JSON。');
        }
    } else project = createEmptyProject(files);
    if (!project || !Array.isArray(project.targets)) {
        throw new ScratchProjectValidationError('现有起始项目的角色数据无法读取。');
    }
    return { files, project };
}

function scratchProjectSpriteId(target: any) {
    const targetId = String(target?.id || '');
    if (targetId) return targetId;
    return `legacy:${createHash('sha256').update(JSON.stringify(target)).digest('hex')}`;
}

export interface ScratchProjectSpriteImage {
    index: number;
    targetId: string;
    name: string;
    assetType?: 'character' | 'prop';
    format: string;
    data: Buffer;
}

export interface ScratchProjectBackdropImage {
    index: number;
    backdropId: string;
    name: string;
    format: string;
    data: Buffer;
}

function scratchProjectBackdropIds(costumes: any[]) {
    const occurrences = new Map<string, number>();
    return costumes.map((item) => {
        const identity = JSON.stringify([
            String(item?.name || ''), String(item?.md5ext || ''), String(item?.assetId || ''), String(item?.dataFormat || ''),
        ]);
        const occurrence = occurrences.get(identity) || 0;
        occurrences.set(identity, occurrence + 1);
        return createHash('sha256').update(identity).update(`:${occurrence}`).digest('hex');
    });
}

/** 从 SB3 中读取每个角色当前造型，供课时编辑页显示素材缩略图。 */
export function scratchProjectSpriteImages(data: Buffer): ScratchProjectSpriteImage[] {
    const files = unzip(data);
    const raw = files.get('project.json');
    if (!raw) throw new ScratchProjectValidationError('起始项目缺少 project.json。');
    let project: any;
    try {
        project = JSON.parse(raw.toString('utf8'));
    } catch {
        throw new ScratchProjectValidationError('起始项目的 project.json 不是有效 JSON。');
    }
    if (!Array.isArray(project?.targets)) throw new ScratchProjectValidationError('起始项目的角色数据无法读取。');

    const sprites: ScratchProjectSpriteImage[] = [];
    for (const target of project.targets) {
        if (target?.isStage) continue;
        const costumes = Array.isArray(target?.costumes) ? target.costumes : [];
        if (!costumes.length) continue;
        const currentIndex = Number.isInteger(target.currentCostume) ? target.currentCostume : 0;
        const selectedIndex = currentIndex >= 0 && currentIndex < costumes.length ? currentIndex : 0;
        const selected = costumes[selectedIndex];
        const format = String(selected?.dataFormat || '');
        if (!format) continue;
        const fileName = String(selected.md5ext || (selected.assetId ? `${selected.assetId}.${format}` : ''));
        const image = files.get(fileName);
        if (!image) continue;
        sprites.push({
            index: sprites.length,
            targetId: scratchProjectSpriteId(target),
            name: String(target.name || `角色${sprites.length + 1}`),
            assetType: target.dtojAssetType === 'prop' || target.dtojAssetType === 'character' ? target.dtojAssetType : undefined,
            format,
            data: image,
        });
    }
    return sprites;
}

/** 读取 Scratch Stage 中的舞台背景，供课时编辑页显示缩略图。 */
export function scratchProjectBackdropImages(data: Buffer): ScratchProjectBackdropImage[] {
    const files = unzip(data);
    const raw = files.get('project.json');
    if (!raw) throw new ScratchProjectValidationError('起始项目缺少 project.json。');
    let project: any;
    try {
        project = JSON.parse(raw.toString('utf8'));
    } catch {
        throw new ScratchProjectValidationError('起始项目的 project.json 不是有效 JSON。');
    }
    if (!Array.isArray(project?.targets)) throw new ScratchProjectValidationError('起始项目的舞台数据无法读取。');
    const stage = project.targets.find((target: any) => target?.isStage);
    const costumes = Array.isArray(stage?.costumes) ? stage.costumes : [];
    const backdropIds = scratchProjectBackdropIds(costumes);
    const backdrops: ScratchProjectBackdropImage[] = [];
    for (let index = 0; index < costumes.length; index += 1) {
        const item = costumes[index];
        const format = String(item?.dataFormat || '');
        const fileName = String(item?.md5ext || (item?.assetId && format ? `${item.assetId}.${format}` : ''));
        const image = files.get(fileName);
        if (!format || !image) continue;
        backdrops.push({
            index,
            backdropId: backdropIds[index],
            name: String(item.name || `背景${index + 1}`),
            format,
            data: image,
        });
    }
    return backdrops;
}

/** 按 Scratch 角色的稳定 ID 删除对应角色，保留 Stage 和其他项目内容。 */
export function removeScratchProjectSprite(data: Buffer, spriteId: string) {
    if (typeof spriteId !== 'string' || !spriteId || spriteId.length > 200) {
        throw new ScratchProjectValidationError('请选择要删除的角色素材。');
    }
    const files = unzip(data);
    const raw = files.get('project.json');
    if (!raw) throw new ScratchProjectValidationError('起始项目缺少 project.json。');
    let project: any;
    try {
        project = JSON.parse(raw.toString('utf8'));
    } catch {
        throw new ScratchProjectValidationError('起始项目的 project.json 不是有效 JSON。');
    }
    if (!Array.isArray(project?.targets)) throw new ScratchProjectValidationError('起始项目的角色数据无法读取。');

    const matchingTargetIndices: number[] = [];
    for (let index = 0; index < project.targets.length; index += 1) {
        const target = project.targets[index];
        if (!target?.isStage && scratchProjectSpriteId(target) === spriteId) matchingTargetIndices.push(index);
    }
    if (matchingTargetIndices.length !== 1) {
        throw new ScratchProjectValidationError('这个角色素材已不存在或标识重复，请刷新页面后重试。');
    }
    const targetIndex = matchingTargetIndices[0];
    const target = project.targets[targetIndex];
    const costumes = Array.isArray(target?.costumes) ? target.costumes : [];
    const currentIndex = Number.isInteger(target.currentCostume) ? target.currentCostume : 0;
    const selectedIndex = currentIndex >= 0 && currentIndex < costumes.length ? currentIndex : 0;
    const selected = costumes[selectedIndex];
    const format = String(selected?.dataFormat || '');
    const fileName = String(selected?.md5ext || (selected?.assetId && format ? `${selected.assetId}.${format}` : ''));
    if (!costumes.length || !format || !files.has(fileName)) {
        throw new ScratchProjectValidationError('这个角色素材已不存在，请刷新页面后重试。');
    }
    project.targets.splice(targetIndex, 1);
    files.set('project.json', Buffer.from(JSON.stringify(project)));
    return projectBuffer(files);
}

/** 从 Scratch Stage 中移除单个舞台背景，始终保留至少一个背景。 */
export function removeScratchProjectBackdrop(data: Buffer, backdropId: string) {
    if (typeof backdropId !== 'string' || !/^[a-f0-9]{64}$/.test(backdropId)) {
        throw new ScratchProjectValidationError('请选择要删除的舞台背景。');
    }
    const files = unzip(data);
    const raw = files.get('project.json');
    if (!raw) throw new ScratchProjectValidationError('起始项目缺少 project.json。');
    let project: any;
    try {
        project = JSON.parse(raw.toString('utf8'));
    } catch {
        throw new ScratchProjectValidationError('起始项目的 project.json 不是有效 JSON。');
    }
    if (!Array.isArray(project?.targets)) throw new ScratchProjectValidationError('起始项目的舞台数据无法读取。');
    const stage = project.targets.find((target: any) => target?.isStage);
    const costumes = Array.isArray(stage?.costumes) ? stage.costumes : [];
    const backdropIndex = scratchProjectBackdropIds(costumes).indexOf(backdropId);
    if (backdropIndex < 0) throw new ScratchProjectValidationError('这个舞台背景已不存在，请刷新页面后重试。');
    if (costumes.length <= 1) throw new ScratchProjectValidationError('Scratch 项目至少需要保留一个舞台背景。');
    costumes.splice(backdropIndex, 1);
    const currentIndex = Number.isInteger(stage.currentCostume) ? stage.currentCostume : 0;
    const nextIndex = currentIndex === backdropIndex
        ? Math.min(backdropIndex, costumes.length - 1)
        : currentIndex > backdropIndex ? currentIndex - 1 : currentIndex;
    stage.currentCostume = Math.max(0, Math.min(nextIndex, costumes.length - 1));
    files.set('project.json', Buffer.from(JSON.stringify(project)));
    return projectBuffer(files);
}

/** 修正旧生成项目中 Scratch VM 无法识别的角色旋转方式。 */
export function normalizeScratchProject(data: Buffer) {
    const files = unzip(data);
    const raw = files.get('project.json');
    if (!raw) throw new ScratchProjectValidationError('Scratch 项目缺少 project.json。');
    let project: any;
    try {
        project = JSON.parse(raw.toString('utf8'));
    } catch {
        throw new ScratchProjectValidationError('Scratch 项目的 project.json 不是有效 JSON。');
    }
    if (!Array.isArray(project?.targets)) throw new ScratchProjectValidationError('Scratch 项目的角色数据无法读取。');
    let changed = false;
    const replacedBackdropFiles = new Set<string>();
    for (const target of project.targets) {
        if (target?.isStage) {
            for (const item of Array.isArray(target.costumes) ? target.costumes : []) {
                if (String(item?.dataFormat || '').toLowerCase() !== 'png') continue;
                const fileName = String(item.md5ext || (item.assetId ? `${item.assetId}.png` : ''));
                const png = files.get(fileName);
                if (!png) continue;
                let svg: Buffer;
                try {
                    svg = scratchStageBackdrop(png);
                } catch {
                    continue;
                }
                const assetId = md5(svg);
                item.bitmapResolution = 1;
                item.dataFormat = 'svg';
                item.assetId = assetId;
                item.md5ext = `${assetId}.svg`;
                item.rotationCenterX = SCRATCH_STAGE_WIDTH / 2;
                item.rotationCenterY = SCRATCH_STAGE_HEIGHT / 2;
                files.set(item.md5ext, svg);
                replacedBackdropFiles.add(fileName);
                changed = true;
            }
        } else {
            if (!SCRATCH_ROTATION_STYLES.has(String(target?.rotationStyle || ''))) {
                target.rotationStyle = 'all around';
                changed = true;
            }
            const costumes = Array.isArray(target.costumes) ? target.costumes : [];
            if (Number(target.x) !== 0 || Number(target.y) !== 0 || Number(target.direction) !== 90
                || costumes.length !== 1 || String(costumes[0]?.dataFormat || '').toLowerCase() !== 'png'
                || Number(costumes[0]?.bitmapResolution) !== 1) continue;
            const item = costumes[0];
            const fileName = String(item.md5ext || (item.assetId ? `${item.assetId}.png` : ''));
            const png = files.get(fileName);
            if (!png) continue;
            let dimensions: { width: number; height: number };
            let visible: ReturnType<typeof pngVisibleBounds>;
            try {
                dimensions = pngSize(png);
                visible = pngVisibleBounds(png);
            } catch {
                continue;
            }
            if (visible.width === dimensions.width && visible.height === dimensions.height) continue;
            const oldFit = scratchSpriteFitPercent(dimensions.width, dimensions.height);
            if (Number(target.size) !== oldFit
                || Number(item.rotationCenterX) !== dimensions.width / 2
                || Number(item.rotationCenterY) !== dimensions.height / 2) continue;
            target.size = scratchSpriteFitPercent(visible.width, visible.height);
            item.rotationCenterX = visible.left + visible.width / 2;
            item.rotationCenterY = visible.top + visible.height / 2;
            changed = true;
        }
    }
    for (const fileName of replacedBackdropFiles) {
        const stillUsed = project.targets.some((target: any) => [
            ...(Array.isArray(target?.costumes) ? target.costumes : []),
            ...(Array.isArray(target?.sounds) ? target.sounds : []),
        ].some((item: any) => String(item?.md5ext || '') === fileName));
        if (!stillUsed) files.delete(fileName);
    }
    if (!changed) return data;
    files.set('project.json', Buffer.from(JSON.stringify(project)));
    return projectBuffer(files);
}

/** 把教师更新的起始项目中新加角色并入学生旧作品，保留学生的脚本和其他项目状态。 */
export function mergeScratchProjectSprites(existing: Buffer, startingProject: Buffer) {
    const normalizedExisting = normalizeScratchProject(existing);
    const files = unzip(normalizedExisting);
    const normalizedStartingProject = normalizeScratchProject(startingProject);
    const startingFiles = unzip(normalizedStartingProject);
    const raw = files.get('project.json');
    const startingRaw = startingFiles.get('project.json');
    if (!raw || !startingRaw) throw new ScratchProjectValidationError('Scratch 项目缺少 project.json。');

    let project: any;
    let starting: any;
    try {
        project = JSON.parse(raw.toString('utf8'));
        starting = JSON.parse(startingFiles.get('project.json')!.toString('utf8'));
    } catch {
        throw new ScratchProjectValidationError('Scratch 项目的 project.json 不是有效 JSON。');
    }
    if (!Array.isArray(project?.targets) || !Array.isArray(starting?.targets)) {
        throw new ScratchProjectValidationError('Scratch 项目的角色数据无法读取。');
    }

    const usedNames = new Set<string>(project.targets.map((target: any) => String(target?.name || '')));
    const existingAssetIds = new Set<string>();
    const addAssetIds = (target: any, into: Set<string>) => {
        for (const item of Array.isArray(target?.costumes) ? target.costumes : []) {
            const assetId = String(item?.assetId || String(item?.md5ext || '').split('.')[0] || '');
            if (assetId) into.add(assetId);
        }
    };
    for (const target of project.targets) addAssetIds(target, existingAssetIds);

    let layerOrder = project.targets.reduce((max: number, target: any) => {
        const value = Number(target?.layerOrder);
        return Number.isFinite(value) ? Math.max(max, value) : max;
    }, project.targets.length - 1) + 1;
    let changed = !normalizedExisting.equals(existing);
    for (const target of starting.targets) {
        if (target?.isStage || !Array.isArray(target?.costumes) || !target.costumes.length) continue;
        const assetIds = new Set<string>();
        addAssetIds(target, assetIds);
        if (!assetIds.size || [...assetIds].every((assetId) => existingAssetIds.has(assetId))) continue;

        const copy = JSON.parse(JSON.stringify(target));
        const originalName = String(target.name || '素材');
        copy.name = usedNames.has(originalName) ? uniqueName(originalName, usedNames) : originalName;
        if (!SCRATCH_ROTATION_STYLES.has(String(copy.rotationStyle || ''))) copy.rotationStyle = 'all around';
        usedNames.add(copy.name);
        copy.layerOrder = layerOrder;
        layerOrder += 1;

        for (const item of [
            ...(Array.isArray(target.costumes) ? target.costumes : []),
            ...(Array.isArray(target.sounds) ? target.sounds : []),
        ]) {
            const format = String(item?.dataFormat || '');
            const fileName = String(item?.md5ext || (item?.assetId && format ? `${item.assetId}.${format}` : ''));
            const asset = startingFiles.get(fileName);
            if (asset) files.set(fileName, asset);
        }
        project.targets.push(copy);
        for (const assetId of assetIds) existingAssetIds.add(assetId);
        changed = true;
    }
    const projectStage = project.targets.find((target: any) => target?.isStage);
    const startingStage = starting.targets.find((target: any) => target?.isStage);
    if (projectStage && startingStage) {
        const costumes = Array.isArray(projectStage.costumes) ? projectStage.costumes : (projectStage.costumes = []);
        const usedBackdropIds = new Set<string>();
        const usedBackdropNames = new Set<string>();
        const backdropAssetId = (item: any) => String(item?.assetId || String(item?.md5ext || '').split('.')[0] || '');
        for (const item of costumes) {
            const id = backdropAssetId(item);
            if (id) usedBackdropIds.add(id);
            if (item?.name) usedBackdropNames.add(String(item.name));
        }
        for (const item of Array.isArray(startingStage.costumes) ? startingStage.costumes : []) {
            const assetId = backdropAssetId(item);
            if (!assetId || usedBackdropIds.has(assetId)) continue;
            const format = String(item?.dataFormat || '');
            const fileName = String(item?.md5ext || (format ? `${assetId}.${format}` : ''));
            const asset = startingFiles.get(fileName);
            if (!asset) continue;
            const copy = JSON.parse(JSON.stringify(item));
            const originalName = String(item.name || '背景');
            if (usedBackdropNames.has(originalName)) copy.name = uniqueName(originalName, usedBackdropNames);
            usedBackdropNames.add(copy.name);
            costumes.push(copy);
            files.set(fileName, asset);
            usedBackdropIds.add(assetId);
            changed = true;
        }
        const currentCostume = Number(projectStage.currentCostume);
        if (!Number.isInteger(currentCostume) || currentCostume < 0 || currentCostume >= costumes.length) {
            projectStage.currentCostume = Math.max(0, costumes.length - 1);
            changed = true;
        }
    }
    if (!changed) return existing;
    files.set('project.json', Buffer.from(JSON.stringify(project)));
    return projectBuffer(files);
}

/** 把生成的 PNG 做成角色，放进新的或已有的 Scratch 项目。 */
export function addSpriteProject(existing: Buffer | null, png: Buffer, spriteLabel: string, spriteType: 'character' | 'prop' = 'character', costumeName = '造型1') {
    const visible = pngVisibleBounds(png);
    const picture = costume(
        costumeName.trim().slice(0, 20) || '造型1', png, 'png',
        visible.left + visible.width / 2,
        visible.top + visible.height / 2,
    );
    const { files, project } = readOrCreateProject(existing);
    const used = new Set<string>(project.targets.map((item) => String(item?.name || '')));
    const name = uniqueName(spriteLabel, used);
    const maxEdge = spriteType === 'prop' ? SCRATCH_PROP_MAX_EDGE : SCRATCH_CHARACTER_MAX_EDGE;
    const fit = scratchSpriteFitPercent(visible.width, visible.height, maxEdge);
    project.targets.push(blankTarget({
        isStage: false,
        id: randomUUID(),
        name,
        currentCostume: 0,
        costumes: [picture.costume],
        layerOrder: project.targets.length,
        visible: true,
        x: 0,
        y: 0,
        size: fit,
        direction: 90,
        draggable: false,
        rotationStyle: 'all around',
        dtojAssetType: spriteType,
    }));
    files.set('project.json', Buffer.from(JSON.stringify(project)));
    files.set(picture.file.name, picture.file.data);
    return projectBuffer(files);
}

/** 给已有角色再加一套造型，不新建角色。 */
export function addSpriteCostume(existing: Buffer, png: Buffer, spriteName: string, costumeName: string) {
    const visible = pngVisibleBounds(png);
    const picture = costume(
        costumeName.trim().slice(0, 20) || '造型', png, 'png',
        visible.left + visible.width / 2,
        visible.top + visible.height / 2,
    );
    const { files, project } = readOrCreateProject(existing);
    const target = project.targets.find((item: any) => !item?.isStage && item?.name === spriteName);
    if (!target || !Array.isArray(target.costumes)) throw new ScratchProjectValidationError('找不到要添加造型的角色。');
    const used = new Set<string>(target.costumes.map((item: any) => String(item?.name || '')));
    picture.costume.name = uniqueName(picture.costume.name, used);
    target.costumes.push(picture.costume);
    files.set('project.json', Buffer.from(JSON.stringify(project)));
    files.set(picture.file.name, picture.file.data);
    return projectBuffer(files);
}

/** 把生成的 PNG 做成 Scratch 舞台背景，放进新的或已有的项目。 */
export function addBackdropProject(existing: Buffer | null, png: Buffer, backdropLabel: string) {
    const { files, project } = readOrCreateProject(existing);
    const stage = project.targets.find((target: any) => target?.isStage);
    if (!stage) throw new ScratchProjectValidationError('现有起始项目缺少 Stage 舞台。');
    const costumes = Array.isArray(stage.costumes) ? stage.costumes : (stage.costumes = []);
    const used = new Set<string>(costumes.map((item: any) => String(item?.name || '')));
    const image = scratchStageBackdrop(png);
    const backdrop = costume(uniqueName(backdropLabel, used), image, 'svg', SCRATCH_STAGE_WIDTH / 2, SCRATCH_STAGE_HEIGHT / 2);
    costumes.push(backdrop.costume);
    stage.currentCostume = costumes.length - 1;
    files.set('project.json', Buffer.from(JSON.stringify(project)));
    files.set(backdrop.file.name, backdrop.file.data);
    return projectBuffer(files);
}
