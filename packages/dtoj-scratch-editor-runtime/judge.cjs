const fs = require('node:fs');
const path = require('node:path');
const { format } = require('node:util');
for (const method of ['log', 'info', 'warn', 'debug']) {
    console[method] = (...args) => process.stderr.write(`${format(...args)}\n`);
}
// The published Node bundle embeds jsdom with an invalid stylesheet path.
const vmRoot = path.resolve(path.dirname(require.resolve('@scratch/scratch-vm')), '../..');
const VirtualMachine = require(path.join(vmRoot, 'src/virtual-machine.js'));
const { ScratchStorage } = require('@scratch/scratch-storage');

async function main() {
    const testData = JSON.parse(fs.readFileSync(0, 'utf8'));
    const wrapped = testData?.$scratch;
    const contract = wrapped && typeof wrapped === 'object' && !Array.isArray(wrapped) ? wrapped : null;
    const input = contract ? contract.input : testData;
    const output = contract ? contract.output : 'result';
    const structuredOutput = Array.isArray(output);
    const outputNames = structuredOutput ? output : [output];
    if (!outputNames.length || outputNames.some(name => typeof name !== 'string' || !name.trim() || name !== name.trim())
        || new Set(outputNames).size !== outputNames.length) {
        throw new Error('测试数据须声明有效且唯一的输出名称。');
    }
    if (!input || Array.isArray(input) || typeof input !== 'object') {
        throw new Error('测试输入须为变量名和值组成的 JSON 对象。');
    }
    const vm = new VirtualMachine();
    vm.attachStorage(new ScratchStorage());
    vm.setTurboMode(true);
    // Judge projects are self-contained and must not load extension code or network assets.
    vm.extensionManager.loadExtensionURL = async () => { throw new Error('评测不支持外部扩展。'); };
    await vm.loadProject(fs.readFileSync(process.argv[2]));
    vm.greenFlag();
    const variables = vm.runtime.targets.flatMap(target => Object.values(target.variables));
    for (const [name, value] of Object.entries(input)) {
        const isList = structuredOutput && Array.isArray(value);
        if (!(isList ? value : [value]).every(item => ['string', 'number', 'boolean'].includes(typeof item))) {
            throw new Error(`输入变量 ${name} 的值无效。`);
        }
        const matches = variables.filter(variable => variable.name === name && variable.type === (isList ? 'list' : ''));
        if (matches.length !== 1) throw new Error(`输入变量 ${name} 必须存在且名称唯一。`);
        matches[0].value = value;
    }
    vm.start();
    const deadline = Date.now() + 30000;
    while (vm.runtime.threads.some(thread => thread.status !== 4)) {
        if (Date.now() > deadline) throw new Error('Scratch 脚本运行超时。');
        await new Promise(resolve => setTimeout(resolve, 1));
    }
    const finalVariables = vm.runtime.targets.flatMap(target => Object.values(target.variables));
    const outputs = outputNames.map(name => {
        const matches = finalVariables.filter(variable => variable.name === name
            && (variable.type === '' || (structuredOutput && variable.type === 'list')));
        if (matches.length !== 1) throw new Error(`输出 ${name} 必须存在且名称唯一。`);
        const { type, value } = matches[0];
        return type === 'list' ? value.map(String) : String(value);
    });
    process.stdout.write(`${structuredOutput ? JSON.stringify(outputs) : outputs[0]}\n`);
    vm.quit();
}

main().then(() => process.exit(0)).catch(error => {
    process.stderr.write(`${error?.message || String(error)}\n`);
    process.exit(1);
});
