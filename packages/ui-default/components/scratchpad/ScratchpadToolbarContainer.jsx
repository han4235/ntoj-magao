import _ from 'lodash';
import PropTypes from 'prop-types';
import React from 'react';
import { connect } from 'react-redux';
import Icon from 'vj/components/react/IconComponent';
import { getAvailableLangs, i18n, request } from 'vj/utils';
import Notification from 'vj/components/notification';
import Toolbar, {
  ToolbarButtonComponent as ToolbarButton,
  ToolbarItemComponent as ToolbarItem,
  ToolbarSplitComponent as ToolbarSplit,
} from './ToolbarComponent';

const mapStateToProps = (state) => ({
  pretestVisible: state.ui.pretest.visible,
  recordsVisible: state.ui.records.visible,
  isPosting: state.ui.isPosting,
  isRunning: state.pretest.isRunning,
  pretestWaitSec: state.ui.pretestWaitSec,
  submitWaitSec: state.ui.submitWaitSec,
  editorLang: state.editor.lang,
  editorCode: state.editor.code,
  pretestInput: state.pretest.input,
  pretestOutput: state.pretest.output,
  pretestStatus: state.pretest.status,
  turtlePreviewVisible: state.ui.turtlePreview.visible,
  turtlePreviewLastRun: state.ui.turtlePreview.lastRun,
});

const mapDispatchToProps = (dispatch) => ({
  togglePanel(uiElement) {
    dispatch({
      type: 'SCRATCHPAD_UI_TOGGLE_VISIBILITY',
      payload: { uiElement },
    });
  },
  setEditorLanguage(lang) {
    dispatch({
      type: 'SCRATCHPAD_EDITOR_SET_LANG',
      payload: lang,
    });
    if (lang !== 'py.py3') {
      dispatch({ type: 'SCRATCHPAD_TURTLE_PREVIEW_CLOSE' });
    }
  },
  hideProjectJudgingPanels() {
    dispatch({
      type: 'SCRATCHPAD_UI_SET_VISIBILITY',
      payload: { uiElement: 'pretest', visibility: false, persist: false },
    });
    dispatch({
      type: 'SCRATCHPAD_UI_SET_VISIBILITY',
      payload: { uiElement: 'records', visibility: false, persist: false },
    });
  },
  openTurtlePreview() {
    dispatch({ type: 'SCRATCHPAD_TURTLE_PREVIEW_OPEN' });
  },
  closeTurtlePreview() {
    dispatch({ type: 'SCRATCHPAD_TURTLE_PREVIEW_CLOSE' });
  },
  postPretest(props) {
    const req = request.post(UiContext.postSubmitUrl, {
      lang: props.editorLang,
      code: props.editorCode,
      input: [props.pretestInput],
      pretest: true,
    });
    dispatch({
      type: 'SCRATCHPAD_POST_PRETEST',
      payload: req,
    });
  },
  postSubmit(props) {
    const req = request.post(UiContext.postSubmitUrl, {
      lang: props.editorLang,
      code: props.editorCode,
    });
    dispatch({
      type: 'SCRATCHPAD_POST_SUBMIT',
      payload: req,
    });
  },
  loadSubmissions() {
    dispatch({
      type: 'SCRATCHPAD_RECORDS_LOAD_SUBMISSIONS',
      payload: request.get(UiContext.getSubmissionsUrl),
    });
  },
  tick() {
    dispatch({
      type: 'SCRATCHPAD_WAITING_TICK',
    });
  },
});

const availableLangs = getAvailableLangs(UiContext.pdoc.config.langs);
const keys = Object.keys(availableLangs);
const problemTags = UiContext.pdoc?.tag || [];
const isTurtleProject = problemTags.includes('Turtle作品');
const isTeachProject = (problemTags.includes('Python作品题') || problemTags.includes('教学题')) && !isTurtleProject;
const isArtworkEditor = isTurtleProject || isTeachProject;

function captureTurtleArtworkPreview() {
  return new Promise((resolve, reject) => {
    const source = document.querySelector('#scratchpad-turtle-canvas svg');
    if (!source) {
      reject(new Error('请先运行绘图，画布完成后再提交作品。'));
      return;
    }
    const bounds = source.getBoundingClientRect();
    const viewBox = source.viewBox?.baseVal;
    const width = Math.max(1, Math.round(viewBox?.width || bounds.width || source.width?.baseVal?.value || 1));
    const height = Math.max(1, Math.round(viewBox?.height || bounds.height || source.height?.baseVal?.value || 1));
    const scale = Math.min(1, 1600 / width, 1200 / height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const xml = new XMLSerializer().serializeToString(source);
    const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const objectUrl = URL.createObjectURL(svgBlob);
    const image = new Image();
    image.onload = () => {
      try {
        const context = canvas.getContext('2d');
        if (!context) throw new Error('无法生成画布截图。');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(objectUrl);
          if (blob) resolve(blob);
          else reject(new Error('无法生成画布截图，请重新运行绘图。'));
        }, 'image/png');
      } catch (error) {
        URL.revokeObjectURL(objectUrl);
        reject(error);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('画布截图生成失败，请重新运行绘图。'));
    };
    image.src = objectUrl;
  });
}

export default connect(mapStateToProps, mapDispatchToProps)(class ScratchpadToolbarContainer extends React.PureComponent {
  static contextTypes = {
    store: PropTypes.object,
  };

  constructor(props) {
    super(props);
    this.state = { submittingArtwork: false };
    if (!availableLangs[this.props.editorLang]) {
      // preference not allowed
      const key = this.props.editorLang ? keys.filter((i) => availableLangs[i].pretest)
        .find((i) => availableLangs[i].pretest.split('.')[0] === this.props.editorLang.split('.')[0]) : '';
      this.props.setEditorLanguage(key || keys[0]);
    }
  }

  componentDidMount() {
    if (isTurtleProject) {
      this.props.hideProjectJudgingPanels();
      this.props.openTurtlePreview();
    } else if (isTeachProject) {
      this.props.closeTurtlePreview();
    } else if (this.props.recordsVisible) this.props.loadSubmissions();
  }

  componentDidUpdate() {
    if (this.props.pretestWaitSec > 0 || this.props.submitWaitSec > 0) {
      setTimeout(() => this.props.tick(), 1000);
    }
  }

  submitArtwork = async () => {
    if (this.state.submittingArtwork) return;
    if (!this.props.editorCode?.trim()) {
      Notification.error('请先填写作品代码。');
      return;
    }
    const latestRun = this.props.turtlePreviewLastRun;
    const run = latestRun?.code === this.props.editorCode ? latestRun : null;
    this.setState({ submittingArtwork: true });
    try {
      let preview = null;
      if (run) {
        try {
          preview = await captureTurtleArtworkPreview();
        } catch {
          // The source and run details remain useful when the canvas cannot be captured.
        }
      }
      const form = new FormData();
      let runStatus = run?.status || 'not_run';
      let runOutput = run?.output || '';
      let runError = run?.error || '';
      if (isTeachProject && this.props.pretestStatus != null) {
        runStatus = this.props.pretestStatus === 1 ? 'accepted' : 'failed';
        runOutput = this.props.pretestOutput || '';
        runError = this.props.pretestStatus === 1 ? '' : (this.props.pretestOutput || '');
      }
      form.append('code', this.props.editorCode);
      form.append('runStatus', runStatus);
      form.append('runOutput', runOutput);
      form.append('runError', runError);
      if (preview) form.append('preview', preview, 'artwork.png');
      await request.postFile(UiContext.turtleArtworkSubmitUrl, form);
      const reviewRequired = !!UiContext.turtleArtworkReviewRequired;
      Notification.success(reviewRequired
        ? '作品已提交，等待老师确认。'
        : '作品已保存到评测记录，可在记录页查看代码。');
    } catch (error) {
      Notification.error(error?.message || '作品提交失败，请稍后重试。');
    } finally {
      this.setState({ submittingArtwork: false });
    }
  };

  render() {
    let canUsePretest = !isTurtleProject && UiContext.pdoc.config?.type === 'default';
    const langInfo = availableLangs[this.props.editorLang];
    if (UiContext.pdoc.config?.type === 'remote_judge' && langInfo) {
      if (langInfo.pretest) canUsePretest = true;
      if (langInfo.validAs && !langInfo.hidden) canUsePretest = true;
    }
    if (langInfo?.pretest === false) canUsePretest = false;
    return (
      <Toolbar>
        {canUsePretest && (
          <ToolbarButton
            disabled={this.props.isPosting || this.props.isRunning || !!this.props.pretestWaitSec}
            className="scratchpad__toolbar__pretest"
            onClick={() => this.props.postPretest(this.props)}
            data-global-hotkey="f9"
            data-tooltip={`${i18n('Pretest Your Code')} (F9)`}
          >
            <Icon name="debug" />
            {' '}
            {i18n('Run Pretest')}
            {' '}
            {this.props.pretestWaitSec ? `(${this.props.pretestWaitSec}s)` : '(F9)'}
          </ToolbarButton>
        )}
        {!isArtworkEditor && (
          <ToolbarButton
            disabled={this.props.isPosting || !!this.props.submitWaitSec}
            className="scratchpad__toolbar__submit"
            onClick={() => this.props.postSubmit(this.props)}
            data-global-hotkey="f10"
            data-tooltip={`${i18n('Submit Your Code')} (F10)`}
          >
            <Icon name="play" />
            {' '}
            {i18n('Submit Solution')}
            {' '}
            {this.props.submitWaitSec ? `(${this.props.submitWaitSec}s)` : '(F10)'}
          </ToolbarButton>
        )}
        {isArtworkEditor && UiContext.turtleArtworkSubmitUrl && (
          <ToolbarButton
            disabled={this.props.isPosting || this.state.submittingArtwork || !this.props.editorCode?.trim()}
            className="scratchpad__toolbar__submit"
            onClick={this.submitArtwork}
            data-tooltip={UiContext.turtleArtworkReviewRequired
              ? '提交后等待老师确认'
              : '保存作品代码'}
          >
            <Icon name="play" />
            {' '}
            {this.state.submittingArtwork ? '正在提交…'
              : (UiContext.turtleArtworkReviewRequired
                ? '提交作品'
                : '保存作品')}
          </ToolbarButton>
        )}
        <ToolbarButton
          data-global-hotkey="alt+q"
          data-tooltip={`${i18n('Quit Scratchpad')} (Alt+Q)`}
          name="problem-sidebar__quit-scratchpad"
        >
          <Icon name="close" />
          {' '}
          {i18n('Exit')}
          {' '}
          (Alt+Q)
        </ToolbarButton>
        {!isTeachProject && (
          <ToolbarItem>
            <select
              className="select"
              disabled={this.props.isPosting}
              value={this.props.editorLang}
              onChange={(ev) => this.props.setEditorLanguage(ev.target.value)}
            >
              {_.map(availableLangs, (val, key) => (
                <option value={key} key={key}>{val.display}</option>
              ))}
            </select>
          </ToolbarItem>
        )}
        <ToolbarSplit />
        {isTurtleProject && this.props.editorLang === 'py.py3' && (
          <ToolbarButton
            activated={this.props.turtlePreviewVisible}
            onClick={this.props.openTurtlePreview}
            data-tooltip={i18n('Turtle Graphics Preview')}
          >
            <Icon name="play" />
            {' '}
            {i18n('Turtle Graphics Open')}
          </ToolbarButton>
        )}
        {canUsePretest && (
          <ToolbarButton
            activated={this.props.pretestVisible}
            onClick={() => this.props.togglePanel('pretest')}
            data-global-hotkey="alt+p"
            data-tooltip={`${i18n('Toggle Pretest Panel')} (Alt+P)`}
          >
            <Icon name="edit" />
            {' '}
            {i18n('Pretest')}
          </ToolbarButton>
        )}
        {!isTurtleProject && !isTeachProject && UiContext.canViewRecord && (
          <ToolbarButton
            activated={this.props.recordsVisible}
            onClick={() => this.props.togglePanel('records')}
            data-global-hotkey="alt+r"
            data-tooltip={`${i18n('Toggle Records Panel')} (Alt+R)`}
          >
            <Icon name="flag" />
            {' '}
            {i18n('Records')}
          </ToolbarButton>
        )}
      </Toolbar>
    );
  }
});
