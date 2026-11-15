'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const profile = require('./templates/wechat_bind_profile.js');

function el(tag) {
  return {
    tag,
    id: '',
    className: '',
    type: '',
    hidden: false,
    textContent: '',
    parentNode: null,
    children: [],
    attrs: {},
    listeners: {},
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = this;
      const at = this.children.indexOf(ref);
      if (at < 0) this.children.push(child);
      else this.children.splice(at, 0, child);
      return child;
    },
    querySelector(sel) {
      const all = [];
      const walk = (node) => {
        all.push(node);
        (node.children || []).forEach(walk);
      };
      walk(this);
      return all.find((node) => matches(node, sel)) || null;
    },
    addEventListener(type, fn) {
      (this.listeners[type] || (this.listeners[type] = [])).push(fn);
    },
    closest(sel) {
      let node = this;
      while (node) {
        if (matches(node, sel)) return node;
        node = node.parentNode;
      }
      return null;
    },
  };
}

function matches(node, sel) {
  if (sel === '#wechat-bind-open') return node.id === 'wechat-bind-open';
  if (sel === '.icon-comment--multiple') return String(node.className).split(/\s+/).includes('icon-comment--multiple');
  if (sel === 'a,button') return node.tag === 'a' || node.tag === 'button';
  return false;
}

test('button is inserted before 发送站内信息 and uses the same class', () => {
  const doc = { createElement: el };
  const actions = el('div');
  const edit = el('a');
  edit.className = 'dtoj-user-btn';
  edit.textContent = '编辑个人信息';
  const group = el('button');
  group.className = 'dtoj-user-btn';
  group.textContent = '加入分组';
  const send = el('a');
  send.className = 'dtoj-user-btn';
  const icon = el('span');
  icon.className = 'icon icon-comment--multiple';
  send.appendChild(icon);
  actions.appendChild(edit);
  actions.appendChild(group);
  actions.appendChild(send);

  const btn = profile.placeButton(doc, actions);
  assert.equal(btn.className, 'dtoj-user-btn');
  assert.equal(btn.textContent, '绑定微信');
  assert.deepEqual(actions.children.map((node) => node.textContent || node.id), [
    '编辑个人信息',
    '加入分组',
    '绑定微信',
    '',
  ]);
  assert.equal(actions.children[3], send);
  assert.equal(profile.placeButton(doc, actions), btn);
});

test('view shows the code once while waiting, then confirm, then unbind', () => {
  const waiting = profile.viewModel('waiting', '123456789012');
  assert.equal(waiting.showCode, true);
  assert.equal(waiting.showMint, true);
  assert.equal(waiting.showQR, false);
  assert.equal(waiting.mintLabel, '重新生成绑定码');
  const scanned = profile.viewModel('waiting', '', 'https://mp.weixin.qq.com/cgi-bin/showqrcode?ticket=abc');
  assert.equal(scanned.showQR, true);
  assert.equal(scanned.showCode, false);
  assert.equal(profile.viewModel('waiting', '', 'https://evil.example/qr').showQR, false);
  assert.equal(waiting.showConfirm, false);
  assert.equal(waiting.label.includes('码高服务号'), true);

  const pending = profile.viewModel('pending', '123456789012');
  assert.equal(pending.showCode, false);
  assert.equal(pending.showConfirm, true);
  assert.equal(pending.showCancel, true);
  assert.equal(pending.showMint, false);

  const bound = profile.viewModel('bound', '');
  assert.equal(bound.showUnbind, true);
  assert.equal(bound.showConfirm, false);
  assert.equal(profile.viewModel('nope', '').status, 'unbound');
});

test('status and code are written as text, not markup', () => {
  const state = { textContent: '', hidden: false };
  const code = { textContent: '', hidden: true };
  const error = { textContent: '', hidden: true };
  const mint = { textContent: '', hidden: false };
  const confirm = { textContent: '', hidden: true };
  const cancel = { textContent: '', hidden: true };
  const unbind = { textContent: '', hidden: true };
  profile.applyView({
    state, code, error, mint, confirm, cancel, unbind,
  }, profile.viewModel('waiting', '123456789012'), 'not-a-known-code');
  assert.equal(code.textContent, '绑定码（只显示这一次）：123456789012');
  assert.equal(error.textContent, profile.errorText('bridge'));
  assert.equal(error.textContent.includes('not-a-known-code'), false);
});

test('profile hook is only rendered for the signed-in user', () => {
  const html = fs.readFileSync(path.join(__dirname, 'templates/partials/user_detail/wechat_bind.html'), 'utf8');
  const src = fs.readFileSync(path.join(__dirname, 'templates/wechat_bind_profile.js'), 'utf8');
  const index = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  assert.equal(html.includes('{% if isSelfProfile and wechatBindURL'), true);
  assert.equal(html.includes('data-self="1"'), true);
  assert.equal(html.includes('码高服务号'), true);
  assert.equal(html.includes('dtoj-user-btn'), true);
  assert.equal(html.includes('innerHTML'), false);
  assert.equal(src.includes('innerHTML'), false);
  assert.equal(src.includes("btn.textContent = '绑定微信'"), true);
  assert.equal(src.includes("btn.className = 'dtoj-user-btn'"), true);
  assert.equal(index.includes('/root/.hydro/wechat-bind.env'), true);
  assert.equal(index.includes('/opt/oj/backend/wechat-bind.env'), true);
  assert.equal(index.includes('text/html'), false);
  assert.equal(index.includes('renderPage'), false);
  assert.equal(index.includes("ctx.on('handler/after/UserDetail#get'"), true);
  assert.equal(index.includes("ctx.on('wechat/homework-reviewed'"), true);
  assert.equal(index.includes("/internal/bind/${op}"), true);
  assert.equal(index.includes('body.isSelfProfile !== true'), true);
  assert.equal(src.includes('{{'), false);
  assert.equal(src.includes('{%'), false);
});
