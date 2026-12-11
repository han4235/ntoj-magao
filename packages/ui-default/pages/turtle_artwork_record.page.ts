import { NamedPage } from 'vj/misc/Page';
import { SKULPT_COLORSYS_MODULE_PATH, SKULPT_COLORSYS_MODULE_SOURCE } from 'vj/components/scratchpad/skulptColorsys';
import { patchSkulptTurtleModule } from 'vj/components/scratchpad/skulptTurtleCompat';

const TURTLE_CANVAS_ID = 'dtoj-artwork-turtle-canvas';
const MAX_OUTPUT_LENGTH = 50000;
const TURTLE_IDLE_TIMEOUT_MS = 60000;
const MAX_TURTLE_DRAW_OPERATIONS = 1000000;
const TURTLE_DRAW_METHODS = [
  'arc', 'arcTo', 'beginPath', 'bezierCurveTo', 'clearRect', 'closePath', 'drawImage', 'ellipse',
  'fill', 'fillRect', 'fillText', 'lineTo', 'moveTo', 'putImageData', 'quadraticCurveTo', 'rect',
  'stroke', 'strokeRect', 'strokeText',
];

type RunawayReason = 'idle-timeout' | 'drawing-limit' | null;

interface TurtleRunawayGuard {
  dispose: () => void;
  getReason: () => RunawayReason;
}

function installTurtleRunawayGuard(Sk: any, target: HTMLDivElement): TurtleRunawayGuard {
  const contextPrototype = (window as any).CanvasRenderingContext2D?.prototype;
  const originalDescriptors = new Map<string, PropertyDescriptor>();
  let drawOperations = 0;
  let reason: RunawayReason = null;
  let disposed = false;
  let lastDrawAt = Date.now();
  const idleTimer = window.setInterval(() => {
    if (reason !== null || Date.now() - lastDrawAt < TURTLE_IDLE_TIMEOUT_MS) return;
    reason = 'idle-timeout';
    Sk.execLimit = 1;
    Sk.execStart = 0;
  }, 1000);

  if (contextPrototype) {
    for (const method of TURTLE_DRAW_METHODS) {
      const descriptor = Object.getOwnPropertyDescriptor(contextPrototype, method);
      if (typeof descriptor?.value !== 'function') continue;
      originalDescriptors.set(method, descriptor);
      const original = descriptor.value;
      Object.defineProperty(contextPrototype, method, {
        ...descriptor,
        value(this: CanvasRenderingContext2D, ...args: any[]) {
          if (!disposed && reason === null && target.contains(this.canvas)) {
            drawOperations += 1;
            lastDrawAt = Date.now();
            if (drawOperations > MAX_TURTLE_DRAW_OPERATIONS) {
              reason = 'drawing-limit';
              Sk.execLimit = 1;
              Sk.execStart = 0;
            }
          }
          return original.apply(this, args);
        },
      });
    }
  }

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      window.clearInterval(idleTimer);
      for (const [method, descriptor] of originalDescriptors) {
        Object.defineProperty(contextPrototype, method, descriptor);
      }
    },
    getReason: () => reason,
  };
}

function alignTurtleCanvasLayers(target: HTMLDivElement) {
  const align = () => {
    const layers = target.querySelectorAll<HTMLCanvasElement>('canvas');
    layers.forEach((layer) => {
      if (layer.style.position !== 'absolute') layer.style.position = 'absolute';
      if (layer.style.left !== '50%') layer.style.left = '50%';
      if (layer.style.top !== '50%') layer.style.top = '50%';
      if (layer.style.transform !== 'translate(-50%, -50%)') layer.style.transform = 'translate(-50%, -50%)';
      if (layer.style.marginTop !== '0px') layer.style.marginTop = '0px';
    });
  };
  const observer = new MutationObserver(align);
  observer.observe(target, { childList: true });
  align();
  return observer;
}

const page = new NamedPage('turtle_artwork_record', () => {
  const root = document.getElementById('dtoj-artwork-workbench');
  const textarea = document.getElementById('dtoj-artwork-code-editor') as HTMLTextAreaElement | null;
  const canvasTarget = document.getElementById(TURTLE_CANVAS_ID) as HTMLDivElement | null;
  if (!root || !textarea || !canvasTarget) return;

  const normalizeCode = (s: string) => s.replace(/\r\n?/g, '\n');
  const originalCodeEl = document.getElementById('dtoj-artwork-original-code');
  let originalCode = normalizeCode(textarea.value);
  if (originalCodeEl?.textContent) {
    try {
      const parsed = JSON.parse(originalCodeEl.textContent);
      if (typeof parsed === 'string') {
        originalCode = normalizeCode(parsed);
        textarea.value = originalCode;
      }
    } catch {
      // fallback to textarea.value
    }
  }

  const runBtn = document.getElementById('dtoj-artwork-run-btn') as HTMLButtonElement | null;
  const stopBtn = document.getElementById('dtoj-artwork-stop-btn') as HTMLButtonElement | null;
  const editToggleBtn = document.getElementById('dtoj-artwork-edit-toggle') as HTMLButtonElement | null;
  const resetBtn = document.getElementById('dtoj-artwork-reset-btn') as HTMLButtonElement | null;
  const copyBtn = document.getElementById('dtoj-artwork-copy-btn') as HTMLButtonElement | null;
  const codeBadge = document.getElementById('dtoj-artwork-code-badge');
  const editHint = document.getElementById('dtoj-artwork-edit-hint');
  const statusBadge = document.getElementById('dtoj-artwork-run-status');
  const outputBox = document.getElementById('dtoj-artwork-live-output');
  const outputPre = outputBox?.querySelector('pre');
  const errorBox = document.getElementById('dtoj-artwork-live-error');
  const errorPre = errorBox?.querySelector('pre');
  const snapshotToggleBtn = document.getElementById('dtoj-artwork-snapshot-toggle') as HTMLButtonElement | null;
  const snapshotWrap = document.getElementById('dtoj-artwork-snapshot-wrap');

  let runtime: any = null;
  let runToken = 0;
  let runActive = false;
  let runawayGuard: TurtleRunawayGuard | null = null;
  let canvasLayerObserver: MutationObserver | null = null;
  let isEditing = false;
  let showingSnapshot = false;

  const setStatus = (text: string, state: 'idle' | 'running' | 'done' | 'error' | 'stopped') => {
    if (!statusBadge) return;
    statusBadge.textContent = text;
    statusBadge.setAttribute('data-state', state);
  };

  const setRunningUi = (running: boolean) => {
    runActive = running;
    if (runBtn) {
      runBtn.disabled = running;
      runBtn.textContent = running ? '⏳ 运行中…' : '▶ 运行画布';
    }
    if (stopBtn) stopBtn.hidden = !running;
  };

  const syncEditUi = () => {
    const modified = textarea.value !== originalCode;
    textarea.readOnly = !isEditing;
    textarea.classList.toggle('is-editing', isEditing);
    if (editToggleBtn) {
      editToggleBtn.textContent = isEditing ? '🔒 切回只读' : '✏️ 临时编辑试跑';
      editToggleBtn.classList.toggle('is-active', isEditing);
    }
    if (resetBtn) resetBtn.hidden = !modified;
    if (editHint) editHint.hidden = !isEditing && !modified;
    if (codeBadge) {
      if (modified) {
        codeBadge.textContent = '已临时修改（未保存，仅用于本地试跑）';
        codeBadge.setAttribute('data-mode', 'modified');
      } else if (isEditing) {
        codeBadge.textContent = '临时调试模式（可修改后点运行）';
        codeBadge.setAttribute('data-mode', 'editing');
      } else {
        codeBadge.textContent = '学生原版代码（只读）';
        codeBadge.setAttribute('data-mode', 'readonly');
      }
    }
  };

  const showLiveCanvas = () => {
    showingSnapshot = false;
    canvasTarget.hidden = false;
    if (snapshotWrap) snapshotWrap.hidden = true;
    if (snapshotToggleBtn) snapshotToggleBtn.textContent = '📷 查看学生提交截图';
  };

  const stopRun = (userStopped = true) => {
    runToken += 1;
    runawayGuard?.dispose();
    runawayGuard = null;
    canvasLayerObserver?.disconnect();
    canvasLayerObserver = null;
    if (runtime) {
      runtime.TurtleGraphics?.stop?.();
      runtime.execLimit = 0;
    }
    if (runActive && userStopped) {
      setStatus('已停止', 'stopped');
    }
    setRunningUi(false);
  };

  const runCode = async () => {
    if (showingSnapshot) showLiveCanvas();
    stopRun(false);
    const token = ++runToken;
    const code = textarea.value || '';
    let liveOutput = '';
    setRunningUi(true);
    setStatus('正在绘图…', 'running');
    if (outputBox && outputPre) {
      outputPre.textContent = '';
      outputBox.hidden = true;
    }
    if (errorBox && errorPre) {
      errorPre.textContent = '';
      errorBox.hidden = true;
    }

    canvasTarget.replaceChildren();
    canvasLayerObserver = alignTurtleCanvasLayers(canvasTarget);
    const width = Math.max(320, canvasTarget.clientWidth || 520);
    const height = Math.max(320, canvasTarget.clientHeight || 440);

    try {
      const imported = await import('vj/components/scratchpad/skulptRuntime');
      const Sk = (imported as any).default || imported;
      runtime = Sk;
      if (token !== runToken) return;

      const builtinRead = (path: string) => {
        const normalizedPath = path.replace(/\\/g, '/').replace(/^\/+/, '');
        if (normalizedPath === SKULPT_COLORSYS_MODULE_PATH) return SKULPT_COLORSYS_MODULE_SOURCE;
        const source = Sk.builtinFiles?.files?.[path];
        if (source === undefined) throw new Error(`Python module is unavailable: ${path}`);
        return source;
      };

      const turtleConfig = Sk.TurtleGraphics || {};
      Object.assign(turtleConfig, {
        target: TURTLE_CANVAS_ID,
        width,
        height,
        animate: true,
      });
      Sk.TurtleGraphics = turtleConfig;
      turtleConfig.reset?.();

      Sk.configure({
        __future__: Sk.python3,
        output: (text: string) => {
          if (token !== runToken) return;
          liveOutput = `${liveOutput}${text}`.slice(-MAX_OUTPUT_LENGTH);
          if (outputBox && outputPre && liveOutput) {
            outputPre.textContent = liveOutput;
            outputBox.hidden = false;
          }
        },
        read: builtinRead,
        execLimit: Number.POSITIVE_INFINITY,
      });

      if (token !== runToken) return;
      const previousOnAfterImport = Sk.onAfterImport;
      const onAfterImport = (name: string) => {
        previousOnAfterImport?.(name);
        if (name !== 'turtle') return;
        const turtleModule = Sk.sysmodules?.quick$lookup?.(new Sk.builtin.str(name));
        patchSkulptTurtleModule(Sk, turtleModule);
      };
      Sk.onAfterImport = onAfterImport;

      const guard = installTurtleRunawayGuard(Sk, canvasTarget);
      runawayGuard = guard;
      try {
        await Sk.misceval.asyncToPromise(() => Sk.importMainWithBody('<stdin>', false, code, true));
      } finally {
        if (Sk.onAfterImport === onAfterImport) Sk.onAfterImport = previousOnAfterImport;
      }

      if (token === runToken) {
        setStatus('绘图完成', 'done');
      }
    } catch (error) {
      if (token === runToken) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        const runawayReason = runawayGuard?.getReason();
        const timedOut = Boolean(runawayReason)
          || (error as any)?.tp$name === 'TimeLimitError'
          || (error as any)?.name === 'TimeLimitError'
          || errorMessage.includes('Program exceeded run time limit');
        const displayError = runawayReason === 'drawing-limit'
          ? '绘图操作次数过多，已自动停止以防止浏览器卡死。'
          : runawayReason === 'idle-timeout' || timedOut
            ? '程序运行超时，已自动停止（可能存在死循环）。'
            : errorMessage;
        setStatus(timedOut ? '运行超时' : '运行出错', 'error');
        if (errorBox && errorPre) {
          errorPre.textContent = displayError;
          errorBox.hidden = false;
        }
      }
    } finally {
      if (token === runToken) {
        runawayGuard?.dispose();
        runawayGuard = null;
        canvasLayerObserver?.disconnect();
        canvasLayerObserver = null;
        setRunningUi(false);
      }
    }
  };

  runBtn?.addEventListener('click', () => {
    void runCode();
  });

  stopBtn?.addEventListener('click', () => {
    stopRun(true);
  });

  editToggleBtn?.addEventListener('click', () => {
    isEditing = !isEditing;
    syncEditUi();
    if (isEditing) textarea.focus();
  });

  resetBtn?.addEventListener('click', () => {
    textarea.value = originalCode;
    syncEditUi();
    void runCode();
  });

  textarea.addEventListener('input', () => {
    syncEditUi();
  });

  textarea.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void runCode();
    }
  });

  copyBtn?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(textarea.value);
      const prev = copyBtn.textContent;
      copyBtn.textContent = '✓ 已复制';
      window.setTimeout(() => {
        copyBtn.textContent = prev || '📋 复制代码';
      }, 1500);
    } catch {
      textarea.select();
      document.execCommand('copy');
    }
  });

  snapshotToggleBtn?.addEventListener('click', () => {
    if (!snapshotWrap) return;
    showingSnapshot = !showingSnapshot;
    canvasTarget.hidden = showingSnapshot;
    snapshotWrap.hidden = !showingSnapshot;
    snapshotToggleBtn.textContent = showingSnapshot ? '🎨 返回实时画布' : '📷 查看学生提交截图';
  });

  window.addEventListener('pagehide', () => stopRun(false));
  syncEditUi();

  requestAnimationFrame(() => {
    void runCode();
  });
});

export default page;
