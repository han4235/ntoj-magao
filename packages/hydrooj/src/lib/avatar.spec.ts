import assert from 'node:assert/strict';
import test from 'node:test';
import avatar, { DEFAULT_AVATAR_BOY_URL, DEFAULT_AVATAR_GIRL_URL, DEFAULT_AVATAR_URL } from './avatar';

test('avatar converges gravatar, qq, github, empty, legacy default, and external URLs to local default avatar', () => {
    assert.equal(avatar(''), DEFAULT_AVATAR_URL);
    assert.equal(avatar('gravatar:student@example.com', 64), DEFAULT_AVATAR_URL);
    assert.equal(avatar('qq:12345678', 64), DEFAULT_AVATAR_URL);
    assert.equal(avatar('github:octocat', 64), DEFAULT_AVATAR_URL);
    assert.equal(avatar('url:https://evil.example.com/a.png', 64), DEFAULT_AVATAR_URL);
    assert.equal(avatar('url://cn.gravatar.com/avatar/abc', 64), DEFAULT_AVATAR_URL);
    assert.equal(avatar('url:/img/avatar.png', 64), DEFAULT_AVATAR_URL);
    assert.equal(avatar('invalid_format', 64), DEFAULT_AVATAR_URL);
});

test('avatar preserves local uploaded avatar paths and boy/girl preset paths', () => {
    assert.equal(avatar('url:/file/13/.avatar.png', 64), '/file/13/.avatar.png');
    assert.equal(avatar('url:/file/13/.avatar.jpg?v=1700000000', 64), '/file/13/.avatar.jpg?v=1700000000');
    assert.equal(avatar('url:/img/avatar_boy.svg', 64), DEFAULT_AVATAR_BOY_URL);
    assert.equal(avatar('url:/img/avatar_girl.svg', 64), DEFAULT_AVATAR_GIRL_URL);
});
