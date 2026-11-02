import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NamedPage } from 'vj/misc/Page';
import { loadReactRedux } from 'vj/utils';

interface TurtlePreviewState {
  editor: { lang: string; code: string };
  ui: { turtlePreview: { runId: number; pendingRun: boolean; lastRun: any } };
}

const initialState: TurtlePreviewState = {
  editor: { lang: 'py.py3', code: '' },
  ui: { turtlePreview: { runId: 0, pendingRun: false, lastRun: null } },
};

function reducer(state = initialState, action: any = {}): TurtlePreviewState {
  switch (action.type) {
    case 'SCRATCHPAD_EDITOR_SET_LANG':
      return { ...state, editor: { ...state.editor, lang: action.payload } };
    case 'SCRATCHPAD_EDITOR_UPDATE_CODE':
      return { ...state, editor: { ...state.editor, code: action.payload } };
    case 'SCRATCHPAD_TURTLE_PREVIEW_RUN':
      return {
        ...state,
        ui: {
          ...state.ui,
          turtlePreview: {
            ...state.ui.turtlePreview,
            runId: state.ui.turtlePreview.runId + 1,
            pendingRun: true,
            lastRun: null,
          },
        },
      };
    case 'SCRATCHPAD_TURTLE_PREVIEW_STARTED':
      return { ...state, ui: { ...state.ui, turtlePreview: { ...state.ui.turtlePreview, pendingRun: false } } };
    case 'SCRATCHPAD_TURTLE_PREVIEW_RESULT':
      return { ...state, ui: { ...state.ui, turtlePreview: { ...state.ui.turtlePreview, lastRun: action.payload } } };
    default:
      return state;
  }
}

const page = new NamedPage(['dtoj_training_detail', 'dtoj_python_lesson'], () => {
  const dialog = document.querySelector<HTMLElement>('[data-turtle-dialog]');
  if (!dialog) return;

  const previewMount = dialog.querySelector<HTMLElement>('[data-turtle-preview]');
  const codeEditor = dialog.querySelector<HTMLTextAreaElement>('[data-turtle-code-editor]');
  const dialogTitle = dialog.querySelector<HTMLElement>('#dtoj-turtle-dialog-title');
  if (!previewMount || !codeEditor || !dialogTitle) return;

  let previewRoot: Root | null = null;
  let store: any = null;
  let previousOverflow = '';
  let mounting: Promise<void> | null = null;

  async function mountPreview() {
    if (previewRoot && store) return;
    if (mounting) return mounting;
    mounting = (async () => {
      const [{ default: TurtlePreview }, redux] = await Promise.all([
        import('../components/scratchpad/ScratchpadTurtlePreview'),
        loadReactRedux(reducer),
      ]);
      const Provider = redux.Provider;
      store = redux.store;
      previewRoot = createRoot(previewMount);
      previewRoot.render(
        <Provider store={store}>
          <TurtlePreview />
        </Provider>,
      );
    })();
    try {
      await mounting;
    } finally {
      mounting = null;
    }
  }

  function closeDialog() {
    if (dialog.hidden) return;
    dialog.hidden = true;
    document.body.style.overflow = previousOverflow;
    codeEditor.value = '';
    previewRoot?.unmount();
    previewRoot = null;
    store = null;
  }

  async function runStep(button: HTMLButtonElement) {
    const workshop = button.closest<HTMLElement>('[data-turtle-workshop]') || document;
    const stepIndex = Number(button.dataset.turtleRunStep);
    const snippets = Array.from(workshop.querySelectorAll<HTMLElement>('[data-turtle-code]'))
      .slice(0, stepIndex + 1)
      .map((element) => element.textContent || '')
      .filter((code) => code.trim());
    if (!snippets.length) return;

    const lessonTitle = button.closest<HTMLElement>('[data-lesson-card]')?.querySelector('h3')?.textContent?.trim()
      || document.querySelector('.section__title')?.textContent?.trim();
    dialogTitle.textContent = `${lessonTitle || 'Python 作品'} · 第 ${stepIndex + 1} 步`;
    codeEditor.value = snippets.join('\n\n');
    dialog.hidden = false;
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    button.disabled = true;
    try {
      await mountPreview();
      store.dispatch({ type: 'SCRATCHPAD_EDITOR_SET_LANG', payload: 'py.py3' });
      store.dispatch({ type: 'SCRATCHPAD_EDITOR_UPDATE_CODE', payload: codeEditor.value });
      await new Promise((resolve) => requestAnimationFrame(resolve));
      store.dispatch({ type: 'SCRATCHPAD_TURTLE_PREVIEW_RUN' });
      codeEditor.focus();
    } catch (error) {
      closeDialog();
      window.alert(`画布暂时打不开：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      button.disabled = false;
    }
  }

  codeEditor.addEventListener('input', () => {
    store?.dispatch({ type: 'SCRATCHPAD_EDITOR_UPDATE_CODE', payload: codeEditor.value });
  });
  dialog.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (target === dialog || target.closest('[data-turtle-dialog-close]')) closeDialog();
  });
  previewMount.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('.scratchpad__turtle-preview__actions button:last-child')) {
      window.setTimeout(closeDialog, 0);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !dialog.hidden) closeDialog();
  });
  document.querySelectorAll<HTMLElement>('[data-turtle-run-step]').forEach((button) => {
    button.addEventListener('click', () => runStep(button as HTMLButtonElement));
  });
});

export default page;
