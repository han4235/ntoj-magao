import Notification from 'vj/components/notification';
import { i18n } from 'vj/utils';

const editorTags = UiContext.pdoc?.tag || [];
const teachEditor = (editorTags.includes('Python作品题') || editorTags.includes('教学题')) && !editorTags.includes('Turtle作品');
const editorConfigKey = teachEditor ? 'editor.config.teach' : 'editor.config';
const editorDefaults = {
  fontSize: 16,
  tabSize: 4,
  wordWrap: 'on',
  minimap: { enabled: false },
};

function readEditorConfig() {
  try {
    return { ...editorDefaults, ...JSON.parse(localStorage.getItem(editorConfigKey) || '{}') };
  } catch (e) {
    return { ...editorDefaults };
  }
}

export default function reducer(state = {
  pretest: {
    // Start each default editor session with the self-test panel expanded.
    visible: UiContext.pdoc.config?.type === 'default',
  },
  records: {
    visible: !(UiContext.pdoc?.tag || []).includes('Python作品题')
      && !(UiContext.pdoc?.tag || []).includes('教学题')
      && UiContext.canViewRecord && localStorage.getItem('scratchpad/records') === 'true',
    isLoading: false,
  },
  turtlePreview: {
    visible: false,
    runId: 0,
    pendingRun: false,
    restorePretestVisible: null,
    lastRun: null,
  },
  settings: {
    visible: false,
    config: readEditorConfig(),
  },
  isPosting: false,
  pretestWaitSec: 0,
  submitWaitSec: 0,
  lastTick: 0,
  activePage: 'problem',
  pendingCommand: '',
}, action: any = {}) {
  switch (action.type) {
    case 'SCRATCHPAD_UI_SET_VISIBILITY': {
      const { uiElement, visibility, persist = true } = action.payload;
      if (uiElement !== 'pretest' && persist) localStorage.setItem(`scratchpad/${uiElement}`, visibility.toString());
      return {
        ...state,
        [uiElement]: {
          ...state[uiElement],
          visible: visibility,
        },
      };
    }
    case 'SCRATCHPAD_UI_TOGGLE_VISIBILITY': {
      const { uiElement } = action.payload;
      if (uiElement !== 'pretest') localStorage.setItem(`scratchpad/${uiElement}`, (!state[uiElement].visible).toString());
      return {
        ...state,
        [uiElement]: {
          ...state[uiElement],
          visible: !state[uiElement].visible,
        },
      };
    }
    case 'SCRATCHPAD_SETTING_UPDATE': {
      const { setting, value } = action.payload;
      const config = {
        ...state.settings.config,
        [setting]: value,
      };
      localStorage.setItem(editorConfigKey, JSON.stringify(config));
      return {
        ...state,
        settings: {
          ...state.settings,
          config,
        },
      };
    }
    case 'SCRATCHPAD_TRIGGER_EDITOR_COMMAND': {
      return {
        ...state,
        pendingCommand: action.payload.command,
      };
    }
    case 'SCRATCHPAD_POST_PRETEST_PENDING':
    case 'SCRATCHPAD_POST_SUBMIT_PENDING': {
      return {
        ...state,
        isPosting: true,
      };
    }
    case 'SCRATCHPAD_POST_PRETEST_FULFILLED':
    case 'SCRATCHPAD_POST_SUBMIT_FULFILLED': {
      Notification.success(i18n('Submitted.'));
      return (action.type === 'SCRATCHPAD_POST_SUBMIT_FULFILLED' && UiContext.canViewRecord)
        ? {
          ...state,
          records: {
            ...state.records,
            visible: true,
          },
          isPosting: false,
          submitWaitSec: 8,
        } : {
          ...state,
          isPosting: false,
          pretestWaitSec: 5,
        };
    }
    case 'SCRATCHPAD_POST_PRETEST_REJECTED':
    case 'SCRATCHPAD_POST_SUBMIT_REJECTED': {
      Notification.error(action.payload.message);
      return {
        ...state,
        isPosting: false,
        pretestWaitSec: 3,
        submitWaitSec: 3,
      };
    }
    case 'SCRATCHPAD_WAITING_TICK': {
      if (Date.now() - state.lastTick < 950) return state;
      return {
        ...state,
        lastTick: Date.now(),
        pretestWaitSec: Math.max(state.pretestWaitSec - 1, 0),
        submitWaitSec: Math.max(state.submitWaitSec - 1, 0),
      };
    }
    case 'SCRATCHPAD_RECORDS_LOAD_SUBMISSIONS_PENDING': {
      return {
        ...state,
        records: {
          ...state.records,
          isLoading: true,
        },
      };
    }
    case 'SCRATCHPAD_RECORDS_LOAD_SUBMISSIONS_REJECTED': {
      Notification.error(action.payload.message);
      return {
        ...state,
        records: {
          ...state.records,
          isLoading: false,
        },
      };
    }
    case 'SCRATCHPAD_RECORDS_LOAD_SUBMISSIONS_FULFILLED': {
      return {
        ...state,
        records: {
          ...state.records,
          isLoading: false,
        },
      };
    }
    case 'SCRATCHPAD_SWITCH_TO_PAGE': {
      let newPage = action.payload;
      if (newPage === state.activePage) newPage = null;
      return {
        ...state,
        activePage: newPage,
      };
    }
    case 'SCRATCHPAD_TURTLE_PREVIEW_OPEN':
    case 'SCRATCHPAD_TURTLE_PREVIEW_RUN': {
      const shouldRun = action.type === 'SCRATCHPAD_TURTLE_PREVIEW_RUN';
      const restorePretestVisible = state.turtlePreview.visible
        ? state.turtlePreview.restorePretestVisible
        : state.pretest.visible;
      return {
        ...state,
        pretest: {
          ...state.pretest,
          visible: false,
        },
        turtlePreview: {
          ...state.turtlePreview,
          visible: true,
          restorePretestVisible,
          ...(shouldRun ? {
            runId: state.turtlePreview.runId + 1,
            pendingRun: true,
            lastRun: null,
          } : {}),
        },
      };
    }
    case 'SCRATCHPAD_TURTLE_PREVIEW_STARTED':
      return {
        ...state,
        turtlePreview: { ...state.turtlePreview, pendingRun: false, lastRun: null },
      };
    case 'SCRATCHPAD_TURTLE_PREVIEW_RESULT':
      return { ...state, turtlePreview: { ...state.turtlePreview, lastRun: action.payload } };
    case 'SCRATCHPAD_TURTLE_PREVIEW_CLEAR':
      return { ...state, turtlePreview: { ...state.turtlePreview, lastRun: null } };
    case 'SCRATCHPAD_TURTLE_PREVIEW_CLOSE': {
      return {
        ...state,
        pretest: {
          ...state.pretest,
          visible: state.turtlePreview.restorePretestVisible ?? state.pretest.visible,
        },
        turtlePreview: {
          ...state.turtlePreview,
          visible: false,
          pendingRun: false,
          restorePretestVisible: null,
        },
      };
    }
    default:
      return state;
  }
}
