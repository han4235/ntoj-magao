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

    async function start() {
        if (!window.GUI) throw new Error('Scratch 编辑器资源没有加载，请刷新页面重试。');
        const gui = window.GUI;
        const scratchStorage = new gui.ScratchStorage();
        addDefaultAssets(scratchStorage, gui);
        const storageConfig = installMaHaoStorage(scratchStorage, previewOnly || saveReference);
        // isEmbedded 会把界面锁成全屏播放，积木区不会出现。
        editorState = new gui.EditorState({ locale: 'zh-cn' }, () => ({ storage: storageConfig }));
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
