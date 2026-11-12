import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { addSpriteCostume, addSpriteProject } from './scratchSb3';
import { validateScratchProjectBuffer } from './scratchProject';

function png(width: number, height: number) {
    const signature = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    const chunk = Buffer.alloc(8 + ihdr.length + 4);
    chunk.writeUInt32BE(ihdr.length, 0);
    chunk.write('IHDR', 4);
    ihdr.copy(chunk, 8);
    return Buffer.concat([signature, chunk]);
}

function unzip(data: Buffer) {
    const eocd = data.length - 22;
    const entries = data.readUInt16LE(eocd + 10);
    const files = new Map<string, Buffer>();
    let offset = data.readUInt32LE(eocd + 16);
    for (let index = 0; index < entries; index++) {
        const method = data.readUInt16LE(offset + 10);
        const compressedSize = data.readUInt32LE(offset + 20);
        const nameLength = data.readUInt16LE(offset + 28);
        const extraLength = data.readUInt16LE(offset + 30);
        const commentLength = data.readUInt16LE(offset + 32);
        const localOffset = data.readUInt32LE(offset + 42);
        const name = data.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
        offset += 46 + nameLength + extraLength + commentLength;
        const body = localOffset + 30 + data.readUInt16LE(localOffset + 26) + data.readUInt16LE(localOffset + 28);
        const compressed = data.subarray(body, body + compressedSize);
        files.set(name, method === 0 ? compressed : inflateRawSync(compressed));
    }
    return files;
}

test('new asset project is a valid sb3 with the generated sprite', () => {
    const image = png(400, 200);
    const sb3 = addSpriteProject(null, image, '小红军');
    const info = validateScratchProjectBuffer(sb3);
    const project = JSON.parse(unzip(sb3).get('project.json').toString());
    assert.equal(info.targets, 2);
    assert.equal(project.targets[1].name, '小红军');
    assert.equal(project.targets[1].costumes[0].dataFormat, 'png');
    assert.ok(unzip(sb3).has(project.targets[1].costumes[0].md5ext));
});

test('asset is added into an existing starting project', () => {
    const first = addSpriteProject(null, png(32, 32), '角色1');
    const second = addSpriteProject(first, png(64, 32), '角色1');
    const project = JSON.parse(unzip(second).get('project.json').toString());
    assert.equal(validateScratchProjectBuffer(second).targets, 3);
    assert.deepEqual(project.targets.map((item) => item.name), ['Stage', '角色1', '角色1-2']);
});

test('extra costume stays on the same sprite', () => {
    const first = addSpriteProject(null, png(32, 32), '白骨精', 'character', '村姑');
    const second = addSpriteCostume(first, png(32, 48), '白骨精', '骷髅');
    const project = JSON.parse(unzip(second).get('project.json').toString());
    assert.equal(project.targets.length, 2);
    assert.deepEqual(project.targets[1].costumes.map((item) => item.name), ['村姑', '骷髅']);
});
