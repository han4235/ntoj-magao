import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import {
    SCRATCH_PROJECT_MAX_BYTES, ScratchProjectValidationError, validateScratchProjectBuffer,
} from './scratchProject';

const crcTable = (() => {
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
    for (const byte of value) crc = crcTable[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function makeZip(entries: { name: string, content: Buffer, method?: 0 | 8, badCrc?: boolean }[]) {
    const locals: Buffer[] = [];
    const central: Buffer[] = [];
    let localOffset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.name);
        const compressed = entry.method === 8 ? deflateRawSync(entry.content) : entry.content;
        const crc = (crc32(entry.content) + (entry.badCrc ? 1 : 0)) >>> 0;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034B50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(entry.method || 0, 8);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(compressed.length, 18);
        local.writeUInt32LE(entry.content.length, 22);
        local.writeUInt16LE(name.length, 26);
        locals.push(local, name, compressed);

        const record = Buffer.alloc(46);
        record.writeUInt32LE(0x02014B50, 0);
        record.writeUInt16LE(20, 4);
        record.writeUInt16LE(20, 6);
        record.writeUInt16LE(0, 8);
        record.writeUInt16LE(entry.method || 0, 10);
        record.writeUInt32LE(crc, 16);
        record.writeUInt32LE(compressed.length, 20);
        record.writeUInt32LE(entry.content.length, 24);
        record.writeUInt16LE(name.length, 28);
        record.writeUInt32LE(localOffset, 42);
        central.push(record, name);
        localOffset += local.length + name.length + compressed.length;
    }
    const centralBytes = Buffer.concat(central);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054B50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralBytes.length, 12);
    eocd.writeUInt32LE(localOffset, 16);
    return Buffer.concat([...locals, centralBytes, eocd]);
}

const projectJson = Buffer.from(JSON.stringify({ targets: [{ isStage: true }], meta: { semver: '3.0.0' } }));

test('accepts a complete Scratch project and validates all ZIP entries', () => {
    const data = makeZip([
        { name: 'project.json', content: projectJson, method: 8 },
        { name: 'costumes/cat.svg', content: Buffer.from('<svg/>') },
    ]);
    assert.deepEqual(validateScratchProjectBuffer(data), { entries: 2, uncompressedBytes: projectJson.length + 6, targets: 1 });
});

test('rejects projects without project.json', () => {
    assert.throws(() => validateScratchProjectBuffer(makeZip([{ name: 'sprite.svg', content: Buffer.from('<svg/>') }])), /缺少 project.json/);
});

test('rejects archive traversal paths', () => {
    assert.throws(() => validateScratchProjectBuffer(makeZip([
        { name: '../project.json', content: projectJson },
    ])), /不安全的文件路径/);
});

test('rejects corrupted asset data, not only corrupted project JSON', () => {
    assert.throws(() => validateScratchProjectBuffer(makeZip([
        { name: 'project.json', content: projectJson },
        { name: 'costumes/cat.svg', content: Buffer.from('<svg/>'), badCrc: true },
    ])), /校验失败/);
});

test('rejects invalid Scratch project JSON and incomplete ZIP files', () => {
    assert.throws(() => validateScratchProjectBuffer(makeZip([
        { name: 'project.json', content: Buffer.from('{bad json') },
    ])), /不是有效 JSON/);
    assert.throws(() => validateScratchProjectBuffer(Buffer.from('PK\u0003\u0004')), ScratchProjectValidationError);
});

test('rejects files above the upload limit', () => {
    assert.throws(() => validateScratchProjectBuffer(Buffer.alloc(SCRATCH_PROJECT_MAX_BYTES + 1)), /不能超过 20 MB/);
});
