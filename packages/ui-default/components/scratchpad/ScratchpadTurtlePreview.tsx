import React from 'react';
import { connect } from 'react-redux';
import { i18n } from 'vj/utils';
import { SKULPT_COLORSYS_MODULE_PATH, SKULPT_COLORSYS_MODULE_SOURCE } from './skulptColorsys';
import { patchSkulptTurtleModule } from './skulptTurtleCompat';

type TurtleRunStatus = 'completed' | 'failed' | 'timeout' | 'stopped';

interface TurtleRunResult {
  code: string;
  status: TurtleRunStatus;
  output: string;
  error: string;
}

interface TurtlePreviewProps {
  code: string;
  runId: number;
  pendingRun: boolean;
  close: () => void;
  started: () => void;
  result: (value: TurtleRunResult) => void;
}

interface TurtlePreviewState {
  output: string;
  running: boolean;
  error: string;
  status: string;
}

const MAX_OUTPUT_LENGTH = 50000;
const TURTLE_IDLE_TIMEOUT_MS = 60000;
const MAX_TURTLE_DRAW_OPERATIONS = 1000000;
const RUN_REQUEST_DELAY_MS = 120;
const TURTLE_CANVAS_ID = 'scratchpad-turtle-canvas';
const TURTLE_DRAW_METHODS = [
  'arc', 'arcTo', 'beginPath', 'bezierCurveTo', 'clearRect', 'closePath', 'drawImage', 'ellipse',
  'fill', 'fillRect', 'fillText', 'lineTo', 'moveTo', 'putImageData', 'quadraticCurveTo', 'rect',
  'stroke', 'strokeRect', 'strokeText',
];

type TurtleRunawayReason = 'idle-timeout' | 'drawing-limit' | null;

interface TurtleRunawayGuard {
  dispose: () => void;
  getReason: () => TurtleRunawayReason;
}

function installTurtleRunawayGuard(Sk: any, target: HTMLDivElement): TurtleRunawayGuard {
  const contextPrototype = (window as any).CanvasRenderingContext2D?.prototype;
  const originalDescriptors = new Map<string, PropertyDescriptor>();
  let drawOperations = 0;
  let reason: TurtleRunawayReason = null;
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
        value: function (this: CanvasRenderingContext2D, ...args: any[]) {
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
    layers.forEach((layer, index) => {
      const marginTop = index === 0 ? '0px' : `-${target.clientHeight}px`;
      if (layer.style.marginTop !== marginTop) layer.style.marginTop = marginTop;
    });
  };
  const observer = new MutationObserver(align);
  observer.observe(target, { childList: true });
  align();
  return observer;
}

const ConnectedScratchpadTurtlePreview: React.ComponentType = connect((state: any) => ({
  code: state.editor.code,
  runId: state.ui.turtlePreview.runId,
  pendingRun: state.ui.turtlePreview.pendingRun,
}), (dispatch) => ({
  close() {
    dispatch({ type: 'SCRATCHPAD_TURTLE_PREVIEW_CLOSE' });
  },
  started() {
    dispatch({ type: 'SCRATCHPAD_TURTLE_PREVIEW_STARTED' });
  },
  result(value: TurtleRunResult) {
    dispatch({ type: 'SCRATCHPAD_TURTLE_PREVIEW_RESULT', payload: value });
  },
}))(class ScratchpadTurtlePreview extends React.PureComponent<TurtlePreviewProps, TurtlePreviewState> {
  state: TurtlePreviewState = {
    output: '',
    running: false,
    error: '',
    status: '',
  };

  private target: HTMLDivElement;
  private runToken = 0;
  private runtime: any;
  private resizeObserver: ResizeObserver;
  private resizeFrame = 0;
  private runRequestTimer = 0;
  private runawayGuard: TurtleRunawayGuard | null = null;
  private observedSize = { width: 0, height: 0 };
  private canvasSize = { width: 0, height: 0 };
  private runActive = false;
  private paused = false;
  private hasRun = false;
  private rerunAfterResize = false;
  private runOutput = '';
  private activeRunCode = '';

  componentDidMount() {
    this.observedSize = this.getCanvasSize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.handleResize);
      this.resizeObserver.observe(this.target);
    } else {
      window.addEventListener('resize', this.handleResize);
    }
    if (this.props.pendingRun) this.scheduleRequestedRun();
  }

  componentDidUpdate(prevProps: TurtlePreviewProps) {
    if (prevProps.runId !== this.props.runId && this.props.pendingRun) this.scheduleRequestedRun();
  }

  componentWillUnmount() {
    this.runToken += 1;
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.handleResize);
    if (this.resizeFrame) cancelAnimationFrame(this.resizeFrame);
    if (this.runRequestTimer) window.clearTimeout(this.runRequestTimer);
    this.runawayGuard?.dispose();
    this.runawayGuard = null;
    if (this.runtime) {
      this.runtime.TurtleGraphics?.stop?.();
      this.runtime.execLimit = 0;
      if (this.runtime.TurtleGraphics?.target === this.target) this.runtime.TurtleGraphics.target = null;
    }
  }

  private getCanvasSize = () => ({
    width: Math.max(1, this.target?.clientWidth || 0),
    height: Math.max(1, this.target?.clientHeight || 0),
  });

  private handleResize = () => {
    const size = this.getCanvasSize();
    if (!size.width || !size.height
      || (size.width === this.observedSize.width && size.height === this.observedSize.height)) return;
    this.observedSize = size;
    if (!this.hasRun) return;
    if (this.runActive) {
      this.rerunAfterResize = true;
      return;
    }
    if (this.paused) return;
    this.scheduleResizeRun();
  };

  private scheduleRequestedRun = () => {
    if (this.runRequestTimer) window.clearTimeout(this.runRequestTimer);
    this.runRequestTimer = window.setTimeout(() => {
      this.runRequestTimer = 0;
      if (this.props.pendingRun) this.runCode();
    }, RUN_REQUEST_DELAY_MS);
  };

  private cancelRequestedRun = () => {
    if (this.runRequestTimer) window.clearTimeout(this.runRequestTimer);
    this.runRequestTimer = 0;
  };

  private scheduleResizeRun = () => {
    if (this.paused) return;
    if (this.resizeFrame) cancelAnimationFrame(this.resizeFrame);
    this.resizeFrame = requestAnimationFrame(() => {
      this.resizeFrame = 0;
      const size = this.getCanvasSize();
      if (size.width !== this.canvasSize.width || size.height !== this.canvasSize.height) this.runCode();
    });
  };

  private runCode = async () => {
    this.cancelRequestedRun();
    this.hasRun = true;
    this.paused = false;
    this.runawayGuard?.dispose();
    this.runawayGuard = null;
    const token = ++this.runToken;
    this.activeRunCode = this.props.code || '';
    this.runActive = true;
    this.canvasSize = this.getCanvasSize();
    this.runOutput = '';
    this.props.started();
    this.setState({ output: '', running: true, error: '', status: i18n('Turtle Graphics Running') });
    this.target?.replaceChildren();
    const canvasLayerObserver = this.target ? alignTurtleCanvasLayers(this.target) : null;
    let runawayGuard: TurtleRunawayGuard | null = null;

    try {
      const imported = await import('./skulptRuntime');
      const Sk = (imported as any).default || imported;
      this.runtime = Sk;
      if (token !== this.runToken || !this.target) return;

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
        width: this.canvasSize.width,
        height: this.canvasSize.height,
        animate: true,
      });
      Sk.TurtleGraphics = turtleConfig;
      turtleConfig.reset?.();
      Sk.configure({
        __future__: Sk.python3,
        output: (text: string) => {
          if (token !== this.runToken) return;
          this.runOutput = `${this.runOutput}${text}`.slice(-MAX_OUTPUT_LENGTH);
          this.setState((state) => ({
            output: this.runOutput,
          }));
        },
        read: builtinRead,
        // Skulpt treats 0 as an immediate timeout. Keep its generated execution
        // checks enabled, but let the turtle guard decide when a run must stop.
        execLimit: Number.POSITIVE_INFINITY,
      });

      if (token !== this.runToken) return;
      const previousOnAfterImport = Sk.onAfterImport;
      const onAfterImport = (name: string) => {
        previousOnAfterImport?.(name);
        if (name !== 'turtle') return;
        const turtleModule = Sk.sysmodules?.quick$lookup?.(new Sk.builtin.str(name));
        patchSkulptTurtleModule(Sk, turtleModule);
      };
      Sk.onAfterImport = onAfterImport;
      // Loading Skulpt can take time on a cold page load. Start the no-drawing
      // watchdog only once the runtime is ready to execute the user's code.
      runawayGuard = installTurtleRunawayGuard(Sk, this.target);
      this.runawayGuard = runawayGuard;
      try {
        await Sk.misceval.asyncToPromise(() => Sk.importMainWithBody('<stdin>', false, this.activeRunCode, true));
      } finally {
        if (Sk.onAfterImport === onAfterImport) Sk.onAfterImport = previousOnAfterImport;
      }
      if (token === this.runToken) {
        this.props.result({ code: this.activeRunCode, status: 'completed', output: this.runOutput, error: '' });
        this.setState({ running: false, status: i18n('Turtle Graphics Completed') });
      }
    } catch (error) {
      if (token === this.runToken) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        const runawayReason = runawayGuard?.getReason();
        const timedOut = Boolean(runawayReason)
          || (error as any)?.tp$name === 'TimeLimitError'
          || (error as any)?.name === 'TimeLimitError'
          || errorMessage.includes('Program exceeded run time limit');
        const displayError = runawayReason === 'drawing-limit'
          ? i18n('Turtle Graphics Drawing Limit Message')
          : runawayReason === 'idle-timeout' || timedOut
            ? i18n('Turtle Graphics Timeout Message')
            : errorMessage;
        this.props.result({
          code: this.activeRunCode,
          status: timedOut ? 'timeout' : 'failed',
          output: this.runOutput,
          error: displayError,
        });
        this.setState({
          running: false,
          status: timedOut ? i18n('Turtle Graphics Timed Out') : i18n('Turtle Graphics Failed'),
          error: displayError,
        });
      }
    } finally {
      canvasLayerObserver?.disconnect();
      runawayGuard?.dispose();
      if (this.runawayGuard === runawayGuard) this.runawayGuard = null;
      if (token === this.runToken) {
        this.runActive = false;
        if (this.rerunAfterResize) {
          this.rerunAfterResize = false;
          this.scheduleResizeRun();
        }
      }
    }
  };

  private pauseCode = () => {
    if (!this.state.running) return;
    this.runToken += 1;
    this.runActive = false;
    this.paused = true;
    this.rerunAfterResize = false;
    if (this.resizeFrame) {
      cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame = 0;
    }
    this.runtime?.TurtleGraphics?.stop?.();
    this.props.result({ code: this.activeRunCode, status: 'stopped', output: this.runOutput, error: '' });
    this.setState({ running: false, status: i18n('Turtle Graphics Paused') });
  };

  private clear = () => {
    this.paused = false;
    this.hasRun = false;
    this.target?.replaceChildren();
    this.props.started();
    this.setState({ output: '', error: '', status: '' });
  };

  private assignTarget = (element: HTMLDivElement | null) => {
    this.target = element;
  };

  render() {
    return (
      <section
        className="scratchpad__turtle-preview"
        aria-label={i18n('Turtle Graphics')}
      >
        <header className="scratchpad__turtle-preview__header">
          <div>
            <strong>{i18n('Turtle Graphics')}</strong>
            {this.state.status && (
              <span className={this.state.error ? 'is-error' : ''}>{this.state.status}</span>
            )}
          </div>
          <div className="scratchpad__turtle-preview__actions">
            <button
              type="button"
              className={this.state.running ? 'is-running' : ''}
              onClick={this.state.running ? this.pauseCode : this.runCode}
            >
              {i18n(this.state.running ? 'Pause' : 'Run')}
            </button>
            <button type="button" disabled={this.state.running} onClick={this.clear}>{i18n('Clear')}</button>
            <button type="button" onClick={this.props.close}>{i18n('Close')}</button>
          </div>
        </header>
        <div id={TURTLE_CANVAS_ID} className="scratchpad__turtle-preview__canvas" ref={this.assignTarget} />
        {(this.state.error || this.state.output) && (
          <div className={`scratchpad__turtle-preview__output${this.state.error ? ' is-error' : ''}`}>
            <div>{this.state.error ? i18n('Error') : i18n('Output')}</div>
            <pre>{this.state.error || this.state.output}</pre>
          </div>
        )}
      </section>
    );
  }
});

export default ConnectedScratchpadTurtlePreview;
