(function () {
    'use strict';

    const workspace = document.getElementById('scratch-workspace');
    if (!workspace) return;
    const status = document.getElementById('scratch-status');
    const saveUrl = workspace.dataset.saveUrl;
    const loadUrl = workspace.dataset.loadUrl;
    const assetPattern = workspace.dataset.assetBaseUrl;
    const editorNode = document.getElementById('scratch-editor-root');
    const saveButton = document.getElementById('scratch-save');
    const submitButton = document.getElementById('scratch-submit');
    const importInput = document.getElementById('scratch-import');
    const exportButton = document.getElementById('scratch-export');
    const demo = workspace.dataset.demo === '1';
    const previewOnly = workspace.dataset.previewOnly === '1';
    const saveStart = workspace.dataset.saveMode === 'start';
    const saveReference = workspace.dataset.saveMode === 'reference';
    const problemEditor = workspace.dataset.editorType === 'problem';
    let editorState;
    let vm;

    function setStatus(message, state) {
        status.textContent = message;
        status.dataset.state = state || '';
    }

    function assetUrl(assetId, format) {
        return assetPattern
            .replace('ASSET_ID', encodeURIComponent(assetId))
            .replace('FORMAT', encodeURIComponent(String(format).toLowerCase()));
    }

    function assetCdnUrl(asset) {
        return `/static/scratch-assets/${encodeURIComponent(asset.assetId)}.${encodeURIComponent(String(asset.dataFormat).toLowerCase())}`;
    }

    function addDefaultAssets(storage, gui) {
        const defaults = gui.buildDefaultProject();
        for (const item of defaults) {
            storage.builtinHelper._store(
                storage.AssetType[item.assetType],
                storage.DataFormat[item.dataFormat],
                item.data,
                item.id,
            );
        }
    }

    function installMaHaoStorage(storage, readOnly = false) {
        const imageAndSound = [storage.AssetType.ImageBitmap, storage.AssetType.ImageVector, storage.AssetType.Sound];
        if (assetPattern) storage.addWebStore(imageAndSound, asset => assetUrl(asset.assetId, asset.dataFormat));
        storage.addWebStore(imageAndSound, assetCdnUrl);
        const originalStore = storage.store.bind(storage);
        storage.store = async function (assetType, dataFormat, data, assetId) {
            const asset = await originalStore(assetType, dataFormat, data, assetId);
            if (!readOnly && assetId && data) {
                const format = String(dataFormat || assetType.runtimeFormat || '').toLowerCase();
                const form = new FormData();
                form.set('file', new File([data], `${assetId}.${format}`, { type: assetType.contentType || 'application/octet-stream' }));
                fetch(assetUrl(assetId, format), { method: 'POST', body: form, credentials: 'same-origin' }).catch(() => {});
            }
            return asset;
        };
        return {
            scratchStorage: storage,
            getLibraryAssetUrl: (assetId, dataFormat) => `/static/scratch-assets/${encodeURIComponent(assetId)}.${encodeURIComponent(String(dataFormat).toLowerCase())}`,
            saveProject: async (projectId, vmState) => {
                if (readOnly) return { id: String(projectId || 'mahao-scratch-project') };
                const saved = await saveWork('draft', false);
                return { id: saved.id || String(projectId || 'mahao-scratch-project') };
            },
        };
    }

    function previewBlob() {
        const renderer = vm && vm.runtime && vm.runtime.renderer;
        if (renderer && typeof renderer.requestSnapshot === 'function') {
            return new Promise((resolve) => {
                let settled = false;
                let timeout;
                const finish = (blob) => {
                    if (settled) return;
                    settled = true;
                    window.clearTimeout(timeout);
                    resolve(blob);
                };
                timeout = window.setTimeout(() => finish(null), 3000);
                try {
                    renderer.requestSnapshot((dataUrl) => {
                        try {
                            const encoded = String(dataUrl || '').split(',')[1];
                            if (!encoded) return finish(null);
                            const binary = window.atob(encoded);
                            const bytes = new Uint8Array(binary.length);
                            for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
                            finish(new Blob([bytes], { type: 'image/png' }));
                        } catch {
                            finish(null);
                        }
                    });
                } catch {
                    finish(null);
                }
            });
        }
        const canvas = editorNode.querySelector('.stage-wrapper canvas, canvas');
        if (!canvas) return Promise.resolve(null);
        return new Promise((resolve) => {
            try {
                canvas.toBlob(resolve, 'image/png');
            } catch {
                resolve(null);
            }
        });
    }

    function newRequestId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
        return `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
    }

    async function saveWork(action, fromGui) {
        if (!vm) throw new Error('Scratch 编辑器还没有准备好。');
        const judgeSubmitUrl = workspace.dataset.judgeSubmitUrl;
        const judging = action === 'submit' && !!judgeSubmitUrl;
        const projectBlob = await vm.saveProjectSb3();
        if (projectBlob.size > 20 * 1024 * 1024) throw new Error('项目文件超过 20 MB，请压缩素材后再保存。');
        const preview = saveReference ? null : await previewBlob();
        if (action === 'submit' && !judging && !preview) throw new Error('没有捕获到舞台预览图，请稍后重试。');
        const form = new FormData();
        form.set('action', judging ? 'draft' : action);
        form.set('requestId', newRequestId());
        form.set('startingProjectVersion', workspace.dataset.startProjectVersion || '0');
        form.set('file', new File([projectBlob], 'scratch-project.sb3', { type: 'application/x.scratch.sb3' }));
        if (preview) form.set('preview', new File([preview], 'preview.png', { type: 'image/png' }));
        let response;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                response = await fetch(saveUrl, {
                    method: 'POST', body: form, credentials: 'same-origin', headers: { Accept: 'application/json' },
                });
                if (response.status < 500 || attempt === 2) break;
            } catch (error) {
                if (attempt === 2) throw error;
            }
            await new Promise(resolve => window.setTimeout(resolve, 500 * (attempt + 1)));
        }
        let payload = {};
        try { payload = await response.json(); } catch { /* keep the HTTP error below */ }
        if (!response.ok || !payload.ok) throw new Error(payload.message || payload.error?.message || `保存失败（HTTP ${response.status}）`);
        if (judging) {
            const submission = new FormData();
            submission.set('lang', 'scratch');
            submission.set('file', new File([projectBlob], 'project.sb3', { type: 'application/x.scratch.sb3' }));
            const judged = await fetch(judgeSubmitUrl, {
                method: 'POST', body: submission, credentials: 'same-origin',
                headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
            });
            const result = await judged.json();
            if (!judged.ok) throw new Error(result.message || '提交评测失败，请重试。');
            if (result.url) window.location.assign(result.url);
            else if (result.rid) window.location.assign(`/record/${result.rid}`);
            else throw new Error('评测记录地址未返回，请查看提交记录。');
            return result;
        }
        if (!fromGui) {
            const message = saveReference ? '老师参考项目已保存。' : saveStart
                ? '起始项目已更新。学生下次打开会看到这份。'
                : problemEditor
                    ? (action === 'submit' ? `第 ${payload.version} 版作品已提交。` : `第 ${payload.version} 版作品草稿已保存。`)
                    : (action === 'submit' ? `第 ${payload.version} 版已提交，等待教师审核。` : `草稿已保存（第 ${payload.version} 版）。`);
            setStatus(message, 'success');
        }
        return payload;
    }

    async function withButton(button, label, task) {
        const originalLabel = button.textContent;
        if (saveButton) saveButton.disabled = true;
        if (submitButton) submitButton.disabled = true;
        button.textContent = label;
        setStatus(label.replace('…', '，请稍候'), '');
        try {
            await task();
        } catch (error) {
            setStatus(error.message || '操作失败，请重试。', 'error');
        } finally {
            if (saveButton) saveButton.disabled = false;
            if (submitButton) submitButton.disabled = false;
            button.textContent = originalLabel;
        }
    }

    function waitForVm() {
        return new Promise((resolve, reject) => {
            const startedAt = Date.now();
            const inspect = () => {
                vm = editorState.store.getState()?.scratchGui?.vm;
                if (vm) return resolve(vm);
                if (Date.now() - startedAt > 30000) return reject(new Error('Scratch 编辑器启动超时。'));
                window.setTimeout(inspect, 120);
            };
            inspect();
        });
    }

    async function loadDefaultProject() {
        const storage = vm.runtime.storage;
        const asset = await storage.load(storage.AssetType.Project, 0);
        if (!asset || !asset.data) throw new Error('没有载入默认作品。');
        await vm.loadProject(asset.data);
        const sprite = vm.runtime.targets.find((target) => !target.isStage);
        if (sprite && String(sprite.getName()).includes('{index}')) {
            if (typeof vm.renameSprite === 'function') vm.renameSprite(sprite.id, '角色1');
            else sprite.sprite.name = '角色1';
        }
    }

    async function loadLatestProject() {
        const response = await fetch(loadUrl, { credentials: 'same-origin' });
        if (saveReference && (!response.ok || response.status === 204)) throw new Error('无法载入老师参考项目。');
        const startingProjectVersion = response.headers.get('X-Scratch-Starting-Project-Version');
        if (/^\d+$/.test(startingProjectVersion || '')) workspace.dataset.startProjectVersion = startingProjectVersion;
        const mergedStartingProject = response.headers.get('X-Scratch-Starting-Project-Merged') === '1';
        if (response.status === 204 || response.status === 404) {
            await loadDefaultProject();
            setStatus('编辑器已就绪。可以从空白作品开始，或导入 .sb3 文件。');
            return;
        }
        if (!response.ok) throw new Error(`载入草稿失败（HTTP ${response.status}）`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        await vm.loadProject(bytes);
        if (saveReference) {
            saveButton.disabled = false;
            setStatus('已载入老师参考项目。');
            return;
        }
        if (previewOnly) {
            setStatus('只读作品查看，可以切换代码、造型和声音。');
            return;
        }
        if (demo) {
            if (typeof vm.start === 'function') vm.start();
            vm.greenFlag();
            setStatus('正在运行这一步。可以看积木，也可以在舞台上观察效果。');
            return;
        }
        if (saveStart) {
            setStatus('已载入起始项目。改完点「保存起始项目」，学生下次打开会看到这份。');
            return;
        }
        setStatus(mergedStartingProject
            ? '已恢复最近保存的作品，并加入本课时新增的起始项目素材。'
            : '已恢复最近保存的作品。');
    }

    const categoryNames = new Map([
        ['Motion', '运动'], ['Looks', '外观'], ['Sound', '声音'], ['Events', '事件'],
        ['Control', '控制'], ['Sensing', '侦测'], ['Operators', '运算'],
        ['Variables', '变量'], ['My Blocks', '自制积木'],
    ]);

    function translateCategories() {
        const walker = document.createTreeWalker(editorNode, NodeFilter.SHOW_TEXT);
        const hits = [];
        while (walker.nextNode()) {
            const value = walker.currentNode.nodeValue;
            const name = categoryNames.get(value.trim());
            if (name) hits.push([walker.currentNode, name]);
        }
        for (const [node, name] of hits) node.nodeValue = name;
    }

    const zhCnMessagePatch = {
        'gui.confirmationPrompt.confirm': '确定',
        'gui.confirmationPrompt.cancel': '取消',
        'gui.gui.shouldDeleteSprite': '确定要删除这个角色吗？',
        'gui.gui.shouldDeleteCostume': '确定要删除这个造型吗？',
        'gui.gui.shouldDeleteSound': '确定要删除这个声音吗？',
        'gui.gui.deleteAssetHeading': '确认删除素材',
        'gui.gui.listPromptAllSpritesMessage': '此列表将对所有角色可见。',
        'gui.SpriteInfo.showSpriteAction': '显示角色',
        'gui.SpriteInfo.hideSpriteAction': '隐藏角色',
        'gui.monitor.contextMenu.hide': '隐藏',
        'gui.stageHeader.saveThumbnail': '设为封面',
        'gui.stageHeader.saveThumbnailMessage': '确定要将当前舞台画面设为作品封面吗？',
        'gui.stageHeader.thumbnailTooltipBody': '<b>「设为封面」</b>会截取当前舞台画面作为作品封面图。',
        'gui.alerts.thumbnailSuccess': '作品封面已设置成功。',
        'gui.alerts.loadingExtensionData': '正在加载扩展…',
        'gui.alerts.cloudInfo': '注意：云变量仅支持数字，不支持字母或符号。<a>{learnMoreLink}</a>',
        'gui.defaultProject.meow': '喵',
        'gui.defaultProject.variable': '我的变量',
        'gui.menuBar.language': '语言',
        'gui.menuBar.debug': '调试',
        'gui.menuBar.home': '首页',
        'gui.menuBar.myStuff': '我的东西',
        'gui.menuBar.modeMenu': '模式',
        'gui.menuBar.normalMode': '普通模式',
        'gui.menuBar.caturdayMode': '猫咪日模式',
        'gui.menuBar.settings': '设置',
        'gui.theme.default': '默认配色',
        'gui.theme.dark': '深色模式',
        'gui.theme.highContrast': '高对比度',
        'gui.blockTheme.default': '默认积木',
        'gui.blockTheme.catBlocks': '猫咪积木',
        'gui.opcodeLabels.online': '在线',
        'gui.sharedMessages.loadFromComputerTitle': '从电脑中上传',
        'gui.sharedMessages.replaceProjectWarning': '是否替换当前作品的内容？',
        'gui.aria.aboutMenu': '关于菜单',
        'gui.aria.accountMenu': '账号菜单',
        'gui.aria.clearButton': '清空',
        'gui.aria.editMenu': '编辑菜单',
        'gui.aria.fileMenu': '文件菜单',
        'gui.aria.languageMenu': '语言菜单',
        'gui.aria.modeMenu': '模式菜单',
        'gui.aria.settingsMenu': '设置菜单',
        'gui.aria.startProjectButton': '开始运行',
        'gui.aria.stopProjectButton': '停止运行',
        'gui.aria.menuBar': '顶部菜单栏',
        'gui.aria.editor': '编辑器',
        'gui.aria.tabList': '标签页列表',
        'gui.aria.codePanel': '代码编辑区',
        'gui.aria.costumesPanel': '造型编辑区',
        'gui.aria.backdropsPanel': '背景编辑区',
        'gui.aria.soundsPanel': '声音编辑区',
        'gui.aria.backpack': '书包',
        'gui.aria.stageAndTarget': '舞台与角色区',
        'gui.aria.stage': '舞台',
        'gui.aria.targetPane': '角色列表区',
        'gui.cards.tutorialsIcon': '教程图标',
        'gui.cards.shrinkIcon': '收起图标',
        'gui.cards.expandIcon': '展开图标',
        'gui.cards.closeIcon': '关闭图标',
        'gui.cards.leftArrowIcon': '左箭头图标',
        'gui.cards.rightArrowIcon': '右箭头图标',
        'gui.cards.previousStepButton': '上一步',
        'gui.cards.nextStepButton': '下一步',
        'gui.library.gettingStarted': '快速入门',
        'gui.library.basics': '基础',
        'gui.library.intermediate': '进阶',
        'gui.library.prompts': '创意提示',
        'gui.library.membershipTag': '会员',
        'gui.libraryItem.memberAssetImgAlt': '蓝色星标表示该素材为会员专属',
        'gui.authorInfo.byUser': '作者：<span>{name}</span>',
        'gui.connection.auto-scanning.scanBeginMessage': '请按下设备上的按钮。',
        'gui.connection.auto-scanning.updatePeripheralButton': '更新设备固件',
        'gui.connection.scanning.updatePeripheralButton': '更新设备固件',
        'gui.connection.updatePeripheral.microBitConnect': '请用 USB 数据线将 {extensionName} 连接到电脑。',
        'gui.connection.updatePeripheral.pressUpdate': '点击「开始更新」并等待更新完成。',
        'gui.connection.updatePeripheral.progress': '正在更新 {progressPercentage}%',
        'gui.connection.updatePeripheral.updateSuccessful': '更新成功！',
        'gui.connection.updatePeripheral.updateFailed': '更新失败。',
        'gui.connection.updatePeripheral.goBackButton': '返回',
        'gui.connection.updatePeripheral.updateNowButton': '开始更新',
        'gui.connection.updatePeripheral.updateAgainButton': '重试',
        'gui.debugModal.title': '调试小助手 | 排错思路',
        'gui.debugModal.previous': '上一页',
        'gui.debugModal.next': '下一页',
        'gui.debugModal.readAloud.title': '大声读出你的程序',
        'gui.debugModal.readAloud.description3': '你的指令清晰明确吗？',
        'gui.debugModal.readAloud.description4': '如果每次运行前需要重置状态，这些初始化积木加上了吗？',
        'gui.debugModal.breakItDown.title': '把程序拆小',
        'gui.debugModal.breakItDown.description1': '把积木拆成小段，逐段点击运行，看看每一段的效果。',
        'gui.debugModal.breakItDown.description2': '每一小段都符合预期后，再把它们拼回主程序。',
        'gui.debugModal.breakItDown.description3': '这个方法叫做「问题分解」。',
        'gui.debugModal.slowItDown.title': '放慢运行速度',
        'gui.debugModal.slowItDown.description1': '电脑执行速度非常快，肉眼可能来不及看清每一步变化。',
        'gui.debugModal.slowItDown.description3': '程序调通后，再把这些等待积木删掉即可。',
        'gui.debugModal.addSoundCheckpoints.title': '用声音做检查点',
        'gui.debugModal.addSoundCheckpoints.description3': '程序调通后，再把用于排查的声音积木删掉。',
        'gui.debugModal.tinkerWithBlockOrder.title': '检查积木顺序',
        'gui.debugModal.tinkerWithBlockOrder.description1': '试着调整一下积木的先后顺序。',
        'gui.debugModal.tinkerWithBlockOrder.description2': '第一步应该先发生什么？',
        'gui.debugModal.tinkerWithBlockOrder.description3': '第二步应该发生什么？',
        'gui.debugModal.tinkerWithBlockOrder.description4': '下一段代码运行前，变量或角色状态需要先重置吗？',
        'gui.debugModal.tinkerWithBlockOrder.description5': '检查一下某块积木应该放在循环或条件判断里面，还是放在外面。',
        'gui.debugModal.toLoopOrNot.title': '要不要加循环',
        'gui.debugModal.toLoopOrNot.description2': '如果使用了「如果…那么…」条件判断，它只需要检查一次，还是需要放进「重复执行」里持续检测？',
        'gui.debugModal.timingAndParallelism.title': '留意时机与并发',
        'gui.debugModal.timingAndParallelism.sectionTitle': '时机与并发',
        'gui.debugModal.timingAndParallelism.description1': '有多个事件同时触发吗？两段脚本同时运行可能会产生意料之外的结果。',
        'gui.debugModal.timingAndParallelism.description2': '可以尝试加一点等待、改用广播或按键触发，看看效果有什么变化。',
        'gui.debugModal.thinkAboutBlockOptions.title': '换个积木试试',
        'gui.debugModal.thinkAboutBlockOptions.description1': '有没有功能相近但更合适的积木？',
        'gui.debugModal.thinkAboutBlockOptions.description3': '试着换一块相近的积木，看看运行效果如何变化。',
        'gui.debugModal.checkTheValues.title': '检查变量数值',
        'gui.debugModal.checkTheValues.description1': '如果用了变量或侦测值，勾选显示它，观察运行那一刻的数值是否正确。',
        'gui.debugModal.checkTheValues.description2': '这个变量应该给所有角色共用，还是仅当前角色使用？',
        'gui.debugModal.checkTheValues.description3': '这个变量是在哪里初始化的，又是在哪里被修改的？',
        'gui.debugModal.checkCodeSequence.title': '检查脚本位置',
        'gui.debugModal.checkCodeSequence.description1': '确认这段代码是不是写在了正确的角色或舞台背景里。',
        'gui.debugModal.checkCodeSequence.description2': '如果写错角色了，可以把脚本拖到目标角色图标上，等图标晃动后松手复制过去。',
        'gui.debugModal.checkCodeSequence.description3': '也可以用底部的「书包」暂存脚本或素材。',
        'gui.debugModal.commentYourCode.title': '给代码加注释',
        'gui.debugModal.commentYourCode.description1': '添加注释既能帮助别人看懂你的思路，也方便你以后回头复习。',
        'gui.debugModal.takeABreak.title': '歇一会儿再看',
        'gui.debugModal.takeABreak.description1': '盯着同一个问题太久，有时反而容易钻牛角尖。',
        'gui.debugModal.takeABreak.description2': '稍微休息一下、喝口水再回来看，往往很快就能发现问题所在。',
        'gui.debugModal.askForHelp.title': '向老师或同学求助',
        'gui.debugModal.askForHelp.description1': '如果还是卡住了，可以把你的思路和现象告诉老师或同学一起排查。',
        'gui.debugModal.askForHelp.description2': '多听听别人的视角，常常能启发新的解法！',
        'gui.extension.faceSensing.name': '人脸侦测',
        'gui.extension.faceSensing.description': '使用摄像头侦测人脸动作。',
        'faceSensing.categoryName': '人脸侦测',
        'faceSensing.betweenEyes': '双眼之间',
        'faceSensing.faceDetected': '侦测到人脸？',
        'faceSensing.faceSize': '人脸大小',
        'faceSensing.faceTilt': '人脸倾斜角度',
        'faceSensing.goToPart': '移到 [PART]',
        'faceSensing.left': '左',
        'faceSensing.leftEar': '左耳',
        'faceSensing.leftEye': '左眼',
        'faceSensing.mouth': '嘴巴',
        'faceSensing.nose': '鼻子',
        'faceSensing.pointInFaceTiltDirection': '面向人脸倾斜的方向',
        'faceSensing.right': '右',
        'faceSensing.rightEar': '右耳',
        'faceSensing.rightEye': '右眼',
        'faceSensing.setSizeToFaceSize': '将大小设为人脸大小',
        'faceSensing.topOfHead': '头顶',
        'faceSensing.whenFaceDetected': '当侦测到人脸',
        'faceSensing.whenSpriteTouchesPart': '当角色碰到 [PART]',
        'faceSensing.whenTilted': '当人脸向 [DIRECTION] 倾斜',
        'gui.extension.microbit.prescanMessage': '打开你的 micro:bit，然后点击下方按钮开始搜索设备。',
        'gui.extension.microbit.scanBeginMessage': '请保持 micro:bit 处于开机状态并靠近电脑。',
        'gui.extension.gdxfor.prescanMessage': '打开你的 Go Direct 传感器，然后点击下方按钮开始搜索设备。',
        'gui.extension.gdxfor.scanBeginMessage': '请保持传感器处于开机状态并靠近电脑。',
        'gui.extension.ev3.prescanMessage': '打开你的乐高 EV3，然后点击下方按钮开始搜索设备。',
        'gui.extension.ev3.scanBeginMessage': '请保持乐高 EV3 处于开机状态并靠近电脑。',
        'gui.extension.boost.prescanMessage': '按下乐高 BOOST 上的按钮，然后点击下方按钮开始搜索设备。',
        'gui.extension.boost.scanBeginMessage': '请保持乐高 BOOST 处于唤醒状态并靠近电脑。',
        'gui.extension.wedo2.prescanMessage': '按下乐高 WeDo 2.0 上的按钮，然后点击下方按钮开始搜索设备。',
        'gui.extension.wedo2.scanBeginMessage': '请保持乐高 WeDo 2.0 处于唤醒状态并靠近电脑。',
        'gui.unsupportedBrowser.previewfaq': '了解更多信息，请访问 <a>{previewFaqLink}</a>。',
        'gui.webglModal.description': '很遗憾，你的浏览器或电脑似乎<a>{webGlLink}</a>，而 Scratch 3.0 需要该技术支持。',
        'gui.webglModal.previewfaq': '了解更多信息，请访问 <a>{previewFaqLink}</a>。',
        'gui.telemetryOptIn.body2': '我们收集的信息仅用于改进产品，不收集任何个人隐私信息。详情请查看 <a>{privacyPolicyLink}</a>。',
    };

    function applyZhCnMessagePatch(state) {
        const localesState = state && state.store && state.store.getState && state.store.getState().locales;
        if (!localesState || !localesState.messagesByLocale || !localesState.messagesByLocale['zh-cn']) return;
        const mergedZhCn = Object.assign({}, localesState.messagesByLocale['zh-cn'], zhCnMessagePatch);
        state.store.dispatch({
            type: 'scratch-gui/locales/UPDATE_LOCALES',
            messagesByLocale: Object.assign({}, localesState.messagesByLocale, { 'zh-cn': mergedZhCn }),
        });
    }

    async function start() {
        if (!window.GUI) throw new Error('Scratch 编辑器资源没有加载，请刷新页面重试。');
        const gui = window.GUI;
        const scratchStorage = new gui.ScratchStorage();
        addDefaultAssets(scratchStorage, gui);
        const storageConfig = installMaHaoStorage(scratchStorage, previewOnly || saveReference);
        // isEmbedded 会把界面锁成全屏播放，积木区不会出现。
        editorState = new gui.EditorState({ locale: 'zh-cn' }, () => ({ storage: storageConfig }));
        applyZhCnMessagePatch(editorState);
        gui.setAppElement(editorNode);
        const root = gui.createStandaloneRoot(editorState, editorNode);
        root.render({
            isEmbedded: false,
            isPlayerOnly: false,
            isFullScreen: false,
            canSave: !previewOnly && !saveReference,
            canCreateNew: false,
            canCreateCopy: false,
            canRemix: false,
        });
        await waitForVm();
        translateCategories();
        new MutationObserver(translateCategories).observe(editorNode, { subtree: true, childList: true, characterData: true });
        await loadLatestProject();
    }

    if (saveButton) saveButton.addEventListener('click', () => withButton(saveButton, '保存中…', () => saveWork('draft', false)));
    if (submitButton) submitButton.addEventListener('click', () => withButton(submitButton, '保存并提交中…', () => saveWork('submit', false)));
    if (importInput) importInput.addEventListener('change', async () => {
        const file = importInput.files && importInput.files[0];
        if (!file) return;
        if (!file.name.toLowerCase().endsWith('.sb3')) {
            setStatus('请选择 .sb3 格式的 Scratch 项目。', 'error');
            importInput.value = '';
            return;
        }
        try {
            await vm.loadProject(new Uint8Array(await file.arrayBuffer()));
            setStatus(`已导入 ${file.name}，请保存或保存并提交作品。`, 'success');
        } catch (error) {
            setStatus(error.message || '无法打开这个 Scratch 项目。', 'error');
        }
        importInput.value = '';
    });
    if (exportButton) exportButton.addEventListener('click', async () => {
        try {
            const blob = await vm.saveProjectSb3();
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = 'scratch-project.sb3';
            anchor.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            setStatus('已导出 .sb3 文件。', 'success');
        } catch (error) {
            setStatus(error.message || '导出失败，请重试。', 'error');
        }
    });

    start().catch((error) => {
        console.error('Scratch 编辑器启动失败', error);
        setStatus(error && error.message ? error.message : String(error || 'Scratch 编辑器启动失败。'), 'error');
    });
}());
