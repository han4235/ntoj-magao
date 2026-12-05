import $ from 'jquery';
import * as yaml from 'js-yaml';
import _ from 'lodash';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { confirm } from 'vj/components/dialog';
import Notification from 'vj/components/notification';
import { downloadProblemSet } from 'vj/components/zipDownloader';
import { NamedPage } from 'vj/misc/Page';
import {
  delay, i18n, loadReactRedux, pjax, request, tpl,
} from 'vj/utils';
import { openDB } from 'vj/utils/db';
import { fetchLatestObjectiveAnswers } from 'vj/utils/objective';

class ProblemPageExtender {
  isExtended = false;
  inProgress = false;
  $content = $('.problem-content-container');
  $contentBound = this.$content.closest('.section');
  $scratchpadContainer = $('.scratchpad-container');

  async extend() {
    if (this.inProgress) return;
    if (this.isExtended) return;
    this.inProgress = true;

    const bound = this.$contentBound
      .get(0)
      .getBoundingClientRect();

    // @ts-ignore
    this.$content.transition({ opacity: 0 }, { duration: 100 });
    await delay(100);

    $('body').addClass('header--collapsed mode--scratchpad');
    await this.$scratchpadContainer
      .css({
        left: bound.left,
        top: bound.top,
        width: bound.width,
        height: bound.height,
      })
      .show()
      .transition({
        // @ts-ignore
        left: 0,
        top: 0,
        width: '100%',
        height: '100%',
      }, {
        duration: 500,
        easing: 'easeOutCubic',
      })
      .promise();

    $('.main > .row').hide();
    $('.footer').hide();
    $(window).scrollTop(0);
    window.document.body.style.overflow = 'hidden';

    this.inProgress = false;
    this.isExtended = true;
  }

  async collapse() {
    if (this.inProgress) return;
    if (!this.isExtended) return;
    this.inProgress = true;

    $(window).scrollTop(0);
    $('.main > .row').show();
    $('.footer').show();

    const bound = this.$contentBound
      .get(0)
      .getBoundingClientRect();

    $('body').removeClass('header--collapsed mode--scratchpad');

    await this.$scratchpadContainer
      .transition({
        // @ts-ignore
        left: bound.left,
        top: bound.top,
        width: bound.width,
        height: bound.height,
      }, {
        duration: 500,
        easing: 'easeOutCubic',
      })
      .promise();

    this.$scratchpadContainer.hide();
    // @ts-ignore
    this.$content.transition({ opacity: 1 }, { duration: 100 });
    window.document.body.style.overflow = 'scroll';

    this.inProgress = false;
    this.isExtended = false;
  }

  toggle() {
    if (this.isExtended) this.collapse();
    else this.extend();
  }
}

const page = new NamedPage(['problem_detail', 'contest_detail_problem', 'homework_detail_problem'], async () => {
  let reactLoaded = false;
  let renderReact = null;
  let unmountReact = null;
  let reactRoot: ReturnType<typeof createRoot> | null = null;
  const extender = new ProblemPageExtender();

  function setupTurtleProject() {
    const tags = (UiContext.pdoc?.tag || []) as string[];
    const isTurtle = tags.includes('Turtle作品');
    const isTeach = tags.includes('Python作品题') || tags.includes('教学题');
    if (!isTurtle && !isTeach) return;

    document.body.classList.add(isTurtle ? 'mode--turtle-project' : 'mode--teach-project');
    const root = document.querySelector<HTMLElement>('.problem-content .typo');
    if (!root) return;

    const codeBlocks = Array.from(root.querySelectorAll<HTMLElement>('pre > code'));
    if (!codeBlocks.length) return;

    if (isTurtle) {
      const intro = document.createElement('section');
      intro.className = 'dtoj-turtle-workshop';
      intro.innerHTML = '<div><strong>作品创作 · 分步绘制</strong>'
        + '<p>点每段代码下方的“运行本步”，代码会自动载入 Python 编辑器，并在海龟画布中呈现累计效果。可以继续修改和创作，不需要提交评测。</p></div>';
      root.insertBefore(intro, root.firstChild);
    }

    const snippets: string[] = [];
    codeBlocks.forEach((code) => {
      const snippet = code.textContent || '';
      if (!snippet.trim()) return;
      snippets.push(snippet.trimEnd());
      const step = snippets.length;
      const cumulativeCode = snippets.join('\n\n');

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'dtoj-turtle-run-step';
      button.textContent = `运行本步 · 第 ${step} 步`;
      button.setAttribute('aria-label', `运行第 ${step} 步`);
      button.addEventListener('click', async () => {
        button.disabled = true;
        button.textContent = isTurtle ? '正在打开作品画布…' : '正在打开编辑器…';
        try {
          await enterScratchpadMode();
          const store = (window as any).store;
          if (!store) throw new Error('编辑器尚未准备好，请稍后重试。');
          store.dispatch({ type: 'SCRATCHPAD_EDITOR_SET_LANG', payload: 'py.py3' });
          store.dispatch({
            type: 'SCRATCHPAD_EDITOR_UPDATE_CODE',
            payload: isTurtle ? cumulativeCode : snippet,
          });
          if (isTurtle) store.dispatch({ type: 'SCRATCHPAD_TURTLE_PREVIEW_RUN' });
          else store.dispatch({ type: 'SCRATCHPAD_TURTLE_PREVIEW_CLOSE' });
          button.disabled = false;
          button.textContent = `重新运行第 ${step} 步`;
        } catch (error) {
          Notification.error(error instanceof Error ? error.message : String(error));
          button.disabled = false;
          button.textContent = `运行本步 · 第 ${step} 步`;
        }
      });
      code.parentElement?.insertAdjacentElement('afterend', button);
    });
  }

  setupTurtleProject();

  async function handleClickDownloadProblem() {
    await downloadProblemSet([UiContext.problemNumId], UiContext.pdoc.title);
  }

  async function scratchpadFadeIn() {
    await $('#scratchpad')
      // @ts-ignore
      .transition(
        { opacity: 1 },
        200,
        'easeOutCubic',
      )
      .promise();
  }

  async function scratchpadFadeOut() {
    await $('#scratchpad')
      // @ts-ignore
      .transition(
        { opacity: 0 },
        200,
        'easeOutCubic',
      )
      .promise();
  }

  async function loadReact() {
    if (reactLoaded) return;
    $('.loader-container').show();

    const { default: WebSocket } = await import('../components/socket');
    const { default: ScratchpadApp } = await import('../components/scratchpad');
    const { default: ScratchpadReducer } = await import('../components/scratchpad/reducers');
    const { Provider, store } = await loadReactRedux(ScratchpadReducer);
    let cacheKey = `${UserContext._id}/${UiContext.pdoc.domainId}/${UiContext.pdoc.docId}`;
    if (UiContext.tdoc?._id) cacheKey += `@${UiContext.tdoc._id}`;
    if (UiContext.trainingId) cacheKey += `@training/${UiContext.trainingId}`;
    try {
      const draft = await (await openDB).get('scratchpad-drafts', cacheKey);
      if (draft) {
        store.dispatch({
          type: 'SCRATCHPAD_EDITOR_HYDRATE',
          payload: {
            code: draft.code ?? UiContext.codeTemplate,
            lang: draft.lang ?? UiContext.codeLang,
          },
        });
      }
    } catch { }

    let previousEditorState = store.getState().editor;
    let write: Promise<any> = Promise.resolve();
    const saveDraft = _.debounce((code: string, lang: string) => {
      write = write
        .then(() => openDB.then((db) => db.put('scratchpad-drafts', { id: cacheKey, code, lang })))
        .catch(() => { });
    }, 400);
    store.subscribe(() => {
      const editor = store.getState().editor;
      if (editor === previousEditorState) return;
      previousEditorState = editor;
      saveDraft(editor.code, editor.lang);
    });

    // @ts-ignore
    window.store = store;
    const sock = new WebSocket(UiContext.ws_prefix + UiContext.pretestConnUrl);
    sock.onmessage = (message) => {
      const msg = JSON.parse(message.data);
      store.dispatch({
        type: 'SCRATCHPAD_RECORDS_PUSH',
        payload: msg,
      });
    };

    renderReact = () => {
      // The turtle step buttons can fire while the scratchpad is already open.
      // Re-creating the root moves the problem DOM again and resets its scroll position.
      if (reactRoot) return;
      const root = createRoot($('#scratchpad').get(0));
      reactRoot = root;
      root.render(
        <Provider store={store}>
          <ScratchpadApp />
        </Provider>,
      );
      unmountReact = () => {
        root.unmount();
        if (reactRoot === root) reactRoot = null;
      };
    };
    reactLoaded = true;
    $('.loader-container').hide();
  }

  let progress = false;

  async function enterScratchpadMode() {
    if (progress) return;
    if (extender.isExtended && reactRoot) return;
    progress = true;
    await extender.extend();
    await loadReact();
    renderReact();
    await scratchpadFadeIn();
    progress = false;
  }

  async function leaveScratchpadMode() {
    if (progress) return;
    progress = true;
    await scratchpadFadeOut();
    $('.problem-content-container').append($('.problem-content'));
    await extender.collapse();
    unmountReact?.();
    unmountReact = null;
    progress = false;
  }

  async function loadObjective() {
    $('.outer-loader-container').show();
    const ans = {};
    const pids = [];
    let cnt = 0;
    const reg = /\{\{ (input|select|multiselect|textarea|dropdown)\(\d+(-\d+)?\)(?:\[([^\]]*)\])? \}\}/g;
    $('.problem-content .typo').children().each((i, e) => {
      if (e.tagName === 'PRE' && !e.children[0].className.includes('#input')) return;
      const questions = [];
      let q;
      while (q = reg.exec(e.textContent)) questions.push(q); // eslint-disable-line no-cond-assign
      for (const [info, type, , options] of questions) {
        cnt++;
        const id = info.replace(/\{\{ (input|select|multiselect|textarea|dropdown)\((\d+(-\d+)?)\)(?:\[([^\]]*)\])? \}\}/, '$2');
        pids.push(id);
        const placeAnchor = () => {
          if (document.getElementById(`p${id}`)) return;
          $(e).prepend(tpl`<span class="dtoj-objective-anchor" id="p${id}"></span>`);
        };
        if (type === 'input') {
          placeAnchor();
          $(e).html($(e).html().replace(info, tpl`
            <div class="objective_${id} medium-3" style="display: inline-block;">
              <input type="text" name="${id}" class="textbox objective-input">
            </div>
          `));
        } else if (type === 'textarea') {
          placeAnchor();
          $(e).html($(e).html().replace(info, tpl`
            <div class="objective_${id} medium-6">
              <textarea name="${id}" class="textbox objective-input"></textarea>
            </div>
          `));
        } else if (type === 'dropdown') {
          placeAnchor();
          const opts = (options || '').split(',').map((s) => s.trim()).filter(Boolean);
          $(e).html($(e).html().replace(info, tpl`
            <div class="objective_${id} medium-3 select-container" style="display: inline-block;">
              <select name="${id}" class="objective-input select">
                <option value=""></option>
                ${{ templateRaw: true, html: opts.map((o) => tpl`<option value="${o}">${o}</option>`).join('') }}
              </select>
            </div>
          `));
        } else {
          if ($(e).next()[0]?.tagName !== 'UL') {
            cnt--;
            return;
          }
          placeAnchor();
          $(e).html($(e).html().replace(info, ''));
          $(e).next('ul').children().each((j, ele) => {
            $(ele).after(tpl`
              <label class="objective_${id} radiobox">
                <input type="${type === 'select' ? 'radio' : 'checkbox'}" name="${id}" class="objective-input" value="${String.fromCharCode(65 + j)}">
                ${String.fromCharCode(65 + j)}. ${{ templateRaw: true, html: ele.innerHTML }}
              </label>
            `);
            $(ele).remove();
          });
        }
      }
    });

    let cacheKey = `${UserContext._id}/${UiContext.pdoc.domainId}/${UiContext.pdoc.docId}`;
    if (UiContext.tdoc?._id && UiContext.tdoc.rule !== 'homework') cacheKey += `@${UiContext.tdoc._id}`;

    let setUpdate;
    const db = await openDB;
    async function saveAns() {
      await db.put('solutions', {
        id: `${cacheKey}#objective`,
        value: JSON.stringify(ans),
      });
    }
    async function clearAns() {
      if (!(await confirm(i18n('All changes will be lost. Are you sure to clear all answers?')))) return;
      await db.put('solutions', {
        id: `${cacheKey}#objective`,
        value: '{}',
      });
      window.location.reload();
    }

    function ProblemNavigation() {
      [, setUpdate] = React.useState(0);
      const update = React.useCallback(() => { setUpdate?.((v) => v + 1); }, []);
      React.useEffect(() => {
        $(document).on('click', update);
        $(document).on('input', update);
        return () => {
          $(document).off('click', update);
          $(document).off('input', update);
        };
      }, [update]);
      return <>
        <div className="contest-problems dtoj-objective-nav">
          {pids.map((i) => <a href="javascript:;" data-objective-jump={`p${i}`} key={i} className={ans[i] ? 'pending ' : ''}>
            <span className="id">{i}</span>
          </a>)}
        </div>
        <li className="menu__item">
          <button className="menu__link" onClick={clearAns}>
            <span className="icon icon-erase" /> {i18n('Clear answers')}
          </button>
        </li>
      </>;
    }

    async function loadAns() {
      const saved = await db.get('solutions', `${cacheKey}#objective`);
      let restored: Record<string, any> | null = null;
      if (typeof saved?.value === 'string') {
        try {
          restored = JSON.parse(saved.value || '{}');
        } catch {
          restored = null;
        }
      } else {
        try {
          restored = await fetchLatestObjectiveAnswers({
            uid: UserContext._id,
            problemDocId: UiContext.pdoc.docId,
            tdoc: UiContext.tdoc,
            tsdoc: UiContext.tsdoc,
            canViewRecord: UiContext.canViewRecord,
            getSubmissionsUrl: UiContext.getSubmissionsUrl,
            getRecordDetailUrl: UiContext.getRecordDetailUrl,
            getJson: (url, qs) => request.get(url, qs, { timeout: 5000 }),
          });
        } catch {
          restored = null;
        }
      }
      if (!restored || typeof restored !== 'object') return;
      const isValidOption = (v) => typeof v === 'string' && v.length === 1 && v.charCodeAt(0) >= 65 && v.charCodeAt(0) <= 90;
      Object.assign(ans, restored);
      for (const [id, val] of Object.entries(ans)) {
        if (Array.isArray(val)) {
          for (const v of val) {
            if (isValidOption(v)) $(`.objective_${id} input[value="${v}"]`).prop('checked', true);
          }
        } else if (val) {
          $(`.objective_${id} input[type=text], .objective_${id} textarea, .objective_${id} select`).val(val.toString());
          if (isValidOption(val)) $(`.objective_${id}.radiobox [value="${val}"]`).prop('checked', true);
        }
      }
      setUpdate?.((v) => v + 1);
    }

    if (cnt) {
      await loadAns();
      $('.problem-content .typo').append(document.getElementsByClassName('nav__item--round').length
        ? `<input type="submit" disabled class="button rounded primary disabled" value="${i18n('Login to Submit')}" />`
        : `<input type="submit" class="button rounded primary" value="${i18n('Submit')}" />`);
      $('.objective-input[type!=checkbox]').on('input change', (e: JQuery.TriggeredEvent<HTMLInputElement>) => {
        if (ans[e.target.name] === e.target.value) return;
        ans[e.target.name] = e.target.value;
        saveAns();
      });
      $('input.objective-input[type=checkbox]').on('input change', (e: JQuery.TriggeredEvent<HTMLInputElement>) => {
        const current = Array.isArray(ans[e.target.name]) ? ans[e.target.name] : [];
        let next: string[];
        if (e.target.checked) {
          next = [...new Set([...current, e.target.value])].sort((a: string, b: string) => a.charCodeAt(0) - b.charCodeAt(0));
        } else {
          next = current.filter((v) => v !== e.target.value);
        }
        if (_.isEqual(current, next)) return;
        if (next.length) ans[e.target.name] = next;
        else delete ans[e.target.name];
        saveAns();
      });
      $('input[type="submit"]').on('click', (e) => {
        e.preventDefault();
        request
          .post(UiContext.postSubmitUrl, {
            lang: '_',
            code: yaml.dump(ans),
          })
          .then((res) => {
            window.location.href = res.url;
          })
          .catch((err) => {
            Notification.error(err.message);
          });
      });
    }
    if (!document.getElementById('problem-navigation')) {
      const ele = document.createElement('div');
      ele.id = 'problem-navigation';
      $('.section--problem-sidebar ol.menu').prepend(ele);
      createRoot(document.getElementById('problem-navigation')).render(<ProblemNavigation />);
    }
    $('.non-scratchpad--hide').hide();
    $('.scratchpad--hide').hide();
    $('.outer-loader-container').hide();
  }

  $(document).on('click', '[name="problem-sidebar__open-scratchpad"]', (ev) => {
    enterScratchpadMode();
    ev.preventDefault();
  });
  $(document).on('click', '[name="problem-sidebar__quit-scratchpad"]', (ev) => {
    leaveScratchpadMode();
    ev.preventDefault();
  });

  $(document).on('click', '[data-lang]', (ev) => {
    ev.preventDefault();
    const url = new URL(window.location.href);
    url.searchParams.set('lang', ev.currentTarget.dataset.lang);
    $('[data-lang]').removeClass('tab--active');
    pjax.request({ url: url.toString() });
    $(ev.currentTarget).addClass('tab--active');
  });
  $(document).on('click', '[name="show_tags"]', (ev) => {
    $(ev.currentTarget).hide();
    $('span.tags').css('display', 'inline-block');
  });
  $('[name="problem-sidebar__download"]').on('click', handleClickDownloadProblem);
  if (UiContext.pdoc.config?.type === 'objective') {
    loadObjective();
    $(document).on('vjContentNew', loadObjective);
  }
});

export default page;
