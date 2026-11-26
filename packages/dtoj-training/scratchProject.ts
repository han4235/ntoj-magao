import fs from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

export const SCRATCH_PROJECT_MAX_BYTES = 20 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const MAX_ENTRIES = 3000;
const MAX_PROJECT_JSON_BYTES = 8 * 1024 * 1024;

export interface ScratchProjectInfo {
    entries: number;
    uncompressedBytes: number;
    targets: number;
}

export class ScratchProjectValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ScratchProjectValidationError';
    }
}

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

function fail(message: string): never {
    throw new ScratchProjectValidationError(message);
}

function findEndOfCentralDirectory(data: Buffer) {
    const minOffset = Math.max(0, data.length - 22 - 65535);
    for (let offset = data.length - 22; offset >= minOffset; offset--) {
        if (data.readUInt32LE(offset) !== 0x06054B50) continue;
        const commentLength = data.readUInt16LE(offset + 20);
        if (offset + 22 + commentLength === data.length) return offset;
    }
    return fail('文件不是完整的 Scratch 项目 ZIP。');
}

function safeArchivePath(path: string) {
    if (!path || path.startsWith('/') || path.includes('\\') || /^[A-Za-z]:/.test(path)) return false;
    const parts = (path.endsWith('/') ? path.slice(0, -1) : path).split('/');
    return parts.length > 0 && parts.every((part) => part && part !== '.' && part !== '..');
}

function readProject(data: Buffer) {
    if (data.length < 22) return fail('Scratch 项目文件不完整。');
    const eocd = findEndOfCentralDirectory(data);
    const disk = data.readUInt16LE(eocd + 4);
    const centralDisk = data.readUInt16LE(eocd + 6);
    const diskEntries = data.readUInt16LE(eocd + 8);
    const entries = data.readUInt16LE(eocd + 10);
    const centralSize = data.readUInt32LE(eocd + 12);
    const centralOffset = data.readUInt32LE(eocd + 16);
    if (disk || centralDisk || diskEntries !== entries) return fail('不支持分卷或 ZIP64 格式的 Scratch 项目。');
    if (!entries || entries > MAX_ENTRIES) return fail('Scratch 项目文件数量异常。');
    if (centralOffset + centralSize > eocd || centralOffset >= data.length) return fail('Scratch 项目的 ZIP 目录损坏。');

    let offset = centralOffset;
    let total = 0;
    let projectJson: Buffer | undefined;
    const seenPaths = new Set<string>();
    for (let index = 0; index < entries; index++) {
        if (offset + 46 > data.length || data.readUInt32LE(offset) !== 0x02014B50) {
            return fail('Scratch 项目的 ZIP 目录损坏。');
        }
        const flags = data.readUInt16LE(offset + 8);
        const method = data.readUInt16LE(offset + 10);
        const expectedCrc = data.readUInt32LE(offset + 16);
        const compressedSize = data.readUInt32LE(offset + 20);
        const uncompressedSize = data.readUInt32LE(offset + 24);
        const nameLength = data.readUInt16LE(offset + 28);
        const extraLength = data.readUInt16LE(offset + 30);
        const commentLength = data.readUInt16LE(offset + 32);
        const localOffset = data.readUInt32LE(offset + 42);
        const end = offset + 46 + nameLength + extraLength + commentLength;
        if (end > data.length) return fail('Scratch 项目的 ZIP 目录损坏。');
        const name = data.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
        offset = end;
        if (!safeArchivePath(name)) return fail('Scratch 项目包含不安全的文件路径。');
        if (flags & 1) return fail('不支持加密的 Scratch 项目文件。');
        if (method !== 0 && method !== 8) return fail('Scratch 项目包含不支持的压缩格式。');
        total += uncompressedSize;
        if (total > MAX_UNCOMPRESSED_BYTES) return fail('Scratch 项目解压后超过 100 MB。');
        if (uncompressedSize > MAX_PROJECT_JSON_BYTES && name === 'project.json') {
            return fail('Scratch 项目的 project.json 过大。');
        }
        if (seenPaths.has(name)) return fail('Scratch 项目包含重复的文件路径。');
        seenPaths.add(name);

        if (localOffset + 30 > data.length || data.readUInt32LE(localOffset) !== 0x04034B50) {
            return fail('Scratch 项目的文件数据损坏。');
        }
        const localFlags = data.readUInt16LE(localOffset + 6);
        const localMethod = data.readUInt16LE(localOffset + 8);
        const localNameLength = data.readUInt16LE(localOffset + 26);
        const localExtraLength = data.readUInt16LE(localOffset + 28);
        const localName = data.subarray(localOffset + 30, localOffset + 30 + localNameLength).toString('utf8');
        const bodyOffset = localOffset + 30 + localNameLength + localExtraLength;
        const bodyEnd = bodyOffset + compressedSize;
        if (localName !== name || localMethod !== method || (localFlags & 1) || bodyEnd > centralOffset) {
            return fail('Scratch 项目的文件数据损坏。');
        }
        const compressed = data.subarray(bodyOffset, bodyEnd);
        let content: Buffer;
        try {
            content = method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed, { maxOutputLength: MAX_UNCOMPRESSED_BYTES });
        } catch {
            return fail(`Scratch 项目的文件无法解压：${name}`);
        }
        if (content.length !== uncompressedSize || crc32(content) !== expectedCrc) {
            return fail(`Scratch 项目的文件校验失败：${name}`);
        }
        if (name === 'project.json') {
            if (uncompressedSize > MAX_PROJECT_JSON_BYTES) return fail('Scratch 项目的 project.json 过大。');
            projectJson = content;
        }
    }
    if (offset !== centralOffset + centralSize) return fail('Scratch 项目的 ZIP 目录长度异常。');
    if (!projectJson) return fail('Scratch 项目缺少 project.json。');
    let project: any;
    try {
        project = JSON.parse(projectJson.toString('utf8'));
    } catch {
        return fail('Scratch 项目的 project.json 不是有效 JSON。');
    }
    if (!project || !Array.isArray(project.targets) || !project.targets.length || project.targets.length > 1000) {
        return fail('Scratch 项目的角色和舞台数据格式不正确。');
    }
    if (!project.meta || typeof project.meta !== 'object') return fail('Scratch 项目缺少有效的版本信息。');
    return { info: { entries, uncompressedBytes: total, targets: project.targets.length }, project };
}

export async function validateScratchProject(filepath: string, size?: number): Promise<ScratchProjectInfo> {
    if (size !== undefined && (!Number.isFinite(size) || size <= 0 || size > SCRATCH_PROJECT_MAX_BYTES)) {
        return fail('Scratch 项目文件必须大于 0，且不能超过 20 MB。');
    }
    const data = await fs.readFile(filepath);
    if (!data.length || data.length > SCRATCH_PROJECT_MAX_BYTES) return fail('Scratch 项目文件必须大于 0，且不能超过 20 MB。');
    return readProject(data).info;
}

export function validateScratchProjectBuffer(data: Buffer): ScratchProjectInfo {
    if (!data.length || data.length > SCRATCH_PROJECT_MAX_BYTES) return fail('Scratch 项目文件必须大于 0，且不能超过 20 MB。');
    return readProject(data).info;
}

/** Keep blocks and their references, without sending media or project metadata. */
export function scratchArtworkBlocks(data: Buffer) {
    if (!data.length || data.length > SCRATCH_PROJECT_MAX_BYTES) return fail('Scratch 项目大小无效。');
    const { project } = readProject(data);
    const targets = project.targets.map(({ name, isStage, blocks, variables, lists, broadcasts }) => ({
        name, isStage, blocks, variables, lists, broadcasts,
    }));
    if (!targets.some(({ blocks }) => blocks && Object.keys(blocks).length)) {
        return fail('该作品没有可分析的积木。');
    }
    return JSON.stringify(targets);
}
