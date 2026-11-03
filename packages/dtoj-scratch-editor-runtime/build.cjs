const fs = require('node:fs/promises');
const path = require('node:path');

const output = path.resolve(__dirname, '../dtoj-training/public/static/scratch-editor');
const standaloneName = 'scratch-gui-standalone.js';

function resolveGuiDist() {
    return path.dirname(require.resolve('@scratch/scratch-gui'));
}

async function copyTreeWithoutMaps(source, destination, filter = () => true) {
    await fs.rm(destination, { recursive: true, force: true });
    await fs.mkdir(destination, { recursive: true });
    for (const entry of await fs.readdir(source, { withFileTypes: true })) {
        if (entry.name.endsWith('.map') || !filter(entry.name)) continue;
        const from = path.join(source, entry.name);
        const to = path.join(destination, entry.name);
        if (entry.isDirectory()) await copyTreeWithoutMaps(from, to, filter);
        else if (entry.isFile()) await fs.copyFile(from, to);
    }
}

async function main() {
    const dist = process.env.SCRATCH_GUI_DIST
        ? path.resolve(process.env.SCRATCH_GUI_DIST)
        : resolveGuiDist();
    const packageRoot = path.dirname(dist);
    const packageInfo = JSON.parse(await fs.readFile(path.join(packageRoot, 'package.json'), 'utf8'));
    if (packageInfo.version !== '15.3.0') throw new Error(`Expected Scratch GUI 15.3.0, found ${packageInfo.version}`);
    await fs.mkdir(output, { recursive: true });
    let bundle = await fs.readFile(path.join(dist, standaloneName), 'utf8');
    bundle = bundle.replaceAll('.p="/"', '.p="/static/scratch-editor/"');
    bundle = bundle.replaceAll('./static/blocks-media/', '/static/scratch-editor/static/blocks-media/');
    const mediaPath = bundle.replace(
        /options:\{media:`\$\{[^}]+\}static\/\$\{([^}]+)\.blocksMediaFolder\}\/`\}/,
        'options:{media:`/static/scratch-editor/static/${$1.blocksMediaFolder}/`}',
    );
    if (mediaPath === bundle) throw new Error('Scratch GUI media path pattern was not found');
    bundle = mediaPath;
    await fs.writeFile(path.join(output, standaloneName), bundle);
    await copyTreeWithoutMaps(path.join(dist, 'chunks'), path.join(output, 'chunks'));
    await copyTreeWithoutMaps(path.join(dist, 'static'), path.join(output, 'static'), (filename) => {
        const locale = filename.match(/\.(am|ar|en|es|fr|ja|pt_BR|sw|tr|uk|zu|zh_TW|zh_CN)\./)?.[1];
        return !locale || locale === 'zh_CN';
    });
    for (const filename of ['LICENSE', 'TRADEMARK']) {
        await fs.copyFile(path.join(packageRoot, filename), path.join(output, `SCRATCH-${filename}`));
    }
    await fs.writeFile(path.join(output, 'NOTICE.txt'), [
        'Scratch GUI standalone runtime',
        `Package: @scratch/scratch-gui ${packageInfo.version}`,
        'Source: https://github.com/scratchfoundation/scratch-editor',
        'License: AGPL-3.0-only. See SCRATCH-LICENSE and SCRATCH-TRADEMARK.',
        'The standalone bundle includes the Scratch VM and Scratch Storage components from the same pinned package release.',
        '',
    ].join('\n'));
    console.log(`Copied Scratch GUI ${packageInfo.version} runtime to ${output}`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
