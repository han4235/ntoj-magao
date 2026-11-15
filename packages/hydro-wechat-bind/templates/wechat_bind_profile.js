'use strict';

(function (factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.WechatBindProfile = api;
})(function () {
  var LABELS = {
    unbound: '未绑定',
    waiting: '绑定码已生成。请用你自己的微信，把 12 位原文发给已关注的码高服务号。',
    pending: '码高服务号已收到绑定码。确认是你本人发出的之后才会绑定。如果不是你发的，点取消。',
    bound: '已绑定',
    conflict: '这次没有绑定。该微信已经绑在别的 OJ 账号上，或当前账号已有绑定。',
  };
  var ERRORS = {
    auth: '请先登录后再绑定。',
    csrf: '页面已过期，请刷新个人主页后再试。',
    unconfigured: '微信绑定还没配置好。',
    unreachable: '暂时连不上绑定服务。',
    rate: '操作太频繁，请稍后再试。',
    bridge: '绑定服务没有完成这次操作。',
  };

  function viewModel(status, code) {
    var known = { unbound: 1, waiting: 1, pending: 1, bound: 1, conflict: 1 };
    var st = known[status] ? status : 'unbound';
    var showCode = st === 'waiting' && typeof code === 'string' && /^[0-9]{12}$/.test(code);
    return {
      status: st,
      label: LABELS[st],
      code: showCode ? code : '',
      showCode: showCode,
      showMint: st !== 'bound' && st !== 'pending',
      mintLabel: (st === 'waiting' || st === 'conflict') ? '重新生成' : '生成绑定码',
      showConfirm: st === 'pending',
      showCancel: st === 'waiting' || st === 'pending',
      showUnbind: st === 'bound',
    };
  }

  function errorText(code) {
    return ERRORS[code] || ERRORS.bridge;
  }

  function applyView(els, model, error) {
    var msg = error ? errorText(error) : '';
    if (els.state) els.state.textContent = model.label;
    if (els.code) {
      els.code.hidden = !model.showCode;
      els.code.textContent = model.showCode ? ('绑定码（只显示这一次）：' + model.code) : '';
    }
    if (els.error) {
      els.error.hidden = !msg;
      els.error.textContent = msg;
    }
    if (els.mint) {
      els.mint.hidden = !model.showMint;
      els.mint.textContent = model.mintLabel;
    }
    if (els.confirm) els.confirm.hidden = !model.showConfirm;
    if (els.cancel) els.cancel.hidden = !model.showCancel;
    if (els.unbind) els.unbind.hidden = !model.showUnbind;
  }

  function placeButton(doc, actions) {
    if (!doc || !actions || typeof actions.querySelector !== 'function') return null;
    var existing = actions.querySelector('#wechat-bind-open');
    if (existing) return existing;
    var btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'dtoj-user-btn';
    btn.id = 'wechat-bind-open';
    btn.textContent = '绑定微信';
    var icon = actions.querySelector('.icon-comment--multiple');
    var send = icon && typeof icon.closest === 'function' ? icon.closest('a,button') : null;
    if (send && send.parentNode === actions) actions.insertBefore(btn, send);
    else actions.appendChild(btn);
    return btn;
  }

  function mount(doc) {
    if (!doc || typeof doc.getElementById !== 'function') return;
    var dialog = doc.getElementById('wechat-bind-dialog');
    if (!dialog || dialog.getAttribute('data-self') !== '1') return;
    if (dialog.getAttribute('data-mounted') === '1') return;
    var actions = doc.querySelector('.dtoj-user-actions');
    var openBtn = placeButton(doc, actions);
    if (!openBtn) return;
    dialog.setAttribute('data-mounted', '1');
    if (dialog.parentNode !== doc.body) doc.body.appendChild(dialog);

    var els = {
      state: dialog.querySelector('#wechat-bind-state'),
      code: dialog.querySelector('#wechat-bind-code'),
      error: dialog.querySelector('#wechat-bind-error'),
      mint: dialog.querySelector('#wechat-bind-mint'),
      confirm: dialog.querySelector('#wechat-bind-confirm'),
      cancel: dialog.querySelector('#wechat-bind-cancel'),
      unbind: dialog.querySelector('#wechat-bind-unbind'),
    };
    var csrf = dialog.getAttribute('data-csrf') || '';
    var url = dialog.getAttribute('data-url') || '';
    var statusURL = dialog.getAttribute('data-status-url') || '';
    var heldCode = '';
    var current = 'unbound';
    var timer = 0;
    var busy = false;

    function paint(status, error) {
      if (status) current = status;
      applyView(els, viewModel(current, heldCode), error || '');
    }

    function take(j) {
      if (!j || typeof j !== 'object') {
        paint(current, 'bridge');
        return;
      }
      if (typeof j.csrf === 'string' && j.csrf) csrf = j.csrf;
      if (typeof j.status === 'string' && j.status) {
        if (j.status !== 'waiting') heldCode = '';
        current = j.status;
      }
      if (current === 'waiting' && typeof j.code === 'string' && /^[0-9]{12}$/.test(j.code)) heldCode = j.code;
      paint(current, typeof j.error === 'string' ? j.error : '');
    }

    function callFetch(target, options) {
      var view = doc.defaultView;
      var fetchFn = view && view.fetch;
      if (!fetchFn) return Promise.reject(new Error('fetch'));
      return fetchFn(target, options).then(function (res) {
        return res.json().then(function (body) {
          return body;
        });
      });
    }

    function refresh() {
      if (!statusURL) return Promise.resolve();
      return callFetch(statusURL, {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
      }).then(take).catch(function () { paint(current, 'unreachable'); });
    }

    function post(op) {
      if (busy || !url) return;
      busy = true;
      callFetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation: op, csrf: csrf }),
      }).then(take).catch(function () {
        paint(current, 'unreachable');
      }).then(function () { busy = false; });
    }

    function setOpen(open) {
      dialog.hidden = !open;
      if (doc.body && doc.body.classList) doc.body.classList.toggle('dtoj-group-dialog-open', !!open);
      if (timer) {
        clearInterval(timer);
        timer = 0;
      }
      if (open) {
        refresh();
        timer = setInterval(function () {
          if (!dialog.hidden && (current === 'waiting' || current === 'pending')) refresh();
        }, 3000);
        if (els.mint && !els.mint.hidden && els.mint.focus) els.mint.focus();
      }
    }

    openBtn.addEventListener('click', function () { setOpen(true); });
    dialog.addEventListener('click', function (ev) {
      var target = ev && ev.target;
      if (target && target.closest && target.closest('[data-wechat-bind-close]')) setOpen(false);
    });
    doc.addEventListener('keydown', function (ev) {
      if (ev && ev.key === 'Escape' && !dialog.hidden) setOpen(false);
    });
    if (els.mint) els.mint.addEventListener('click', function () { post('mint'); });
    if (els.confirm) els.confirm.addEventListener('click', function () { post('confirm'); });
    if (els.cancel) els.cancel.addEventListener('click', function () { post('cancel'); });
    if (els.unbind) els.unbind.addEventListener('click', function () { post('unbind'); });
    paint('unbound', '');
  }

  return {
    viewModel: viewModel,
    errorText: errorText,
    applyView: applyView,
    placeButton: placeButton,
    mount: mount,
  };
});
