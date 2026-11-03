import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { ScratchProjectValidationError } from './scratchProject';

const BACKDROP = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#ffffff"/></svg>',
);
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

function zipStore(files: { name: string, data: Buffer }[]) {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const file of files) {
        const name = Buffer.from(file.name);
        const crc = crc32(file.data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034B50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 8);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(file.data.length, 18);
        local.writeUInt32LE(file.data.length, 22);
        local.writeUInt16LE(name.length, 26);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014B50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(file.data.length, 20);
        central.writeUInt32LE(file.data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(offset, 42);
        const localBytes = Buffer.concat([local, name, file.data]);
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

export interface ScratchProjectSpriteImage {
    index: number;
    name: string;
    format: string;
    data: Buffer;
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
            name: String(target.name || `角色${sprites.length + 1}`),
            format,
            data: image,
        });
    }
    return sprites;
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
    for (const target of project.targets) {
        if (target?.isStage || SCRATCH_ROTATION_STYLES.has(String(target?.rotationStyle || ''))) continue;
        target.rotationStyle = 'all around';
        changed = true;
    }
    if (!changed) return data;
    files.set('project.json', Buffer.from(JSON.stringify(project)));
    return projectBuffer(files);
}

/** 把教师更新的起始项目中新加角色并入学生旧作品，保留学生的脚本和其他项目状态。 */
export function mergeScratchProjectSprites(existing: Buffer, startingProject: Buffer) {
    const normalizedExisting = normalizeScratchProject(existing);
    const files = unzip(normalizedExisting);
    const startingFiles = unzip(startingProject);
    const raw = files.get('project.json');
    const startingRaw = startingFiles.get('project.json');
    if (!raw || !startingRaw) throw new ScratchProjectValidationError('Scratch 项目缺少 project.json。');

    let project: any;
    let starting: any;
    try {
        project = JSON.parse(raw.toString('utf8'));
        starting = JSON.parse(startingRaw.toString('utf8'));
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
    if (!changed) return existing;
    files.set('project.json', Buffer.from(JSON.stringify(project)));
    return projectBuffer(files);
}

/** 把生成的 PNG 做成角色，放进新的或已有的 Scratch 项目。 */
export function addSpriteProject(existing: Buffer | null, png: Buffer, spriteLabel: string) {
    const { width, height } = pngSize(png);
    const picture = costume('造型1', png, 'png', Math.round(width / 2), Math.round(height / 2));
    const files = existing ? unzip(existing) : new Map<string, Buffer>();
    const raw = files.get('project.json');
    let project: any;
    if (raw) {
        try {
            project = JSON.parse(raw.toString('utf8'));
        } catch {
            throw new ScratchProjectValidationError('现有起始项目的 project.json 不是有效 JSON。');
        }
    } else {
        const backdrop = costume('背景1', BACKDROP, 'svg', 240, 180);
        project = {
            targets: [
                blankTarget({
                    isStage: true,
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
    }
    if (!project || !Array.isArray(project.targets)) {
        throw new ScratchProjectValidationError('现有起始项目的角色数据无法读取。');
    }
    const used = new Set<string>(project.targets.map((item) => String(item?.name || '')));
    const name = uniqueName(spriteLabel, used);
    const fit = Math.max(10, Math.min(100, Math.round((180 / Math.max(width, height)) * 100)));
    project.targets.push(blankTarget({
        isStage: false,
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
    }));
    files.set('project.json', Buffer.from(JSON.stringify(project)));
    files.set(picture.file.name, picture.file.data);
    return projectBuffer(files);
}
