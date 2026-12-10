import test from 'node:test';
import assert from 'node:assert/strict';

import { isTrackRequiredPath, normalizeApplicationNote } from './subjectTrackApplicationRules';

test('isTrackRequiredPath matches learning routes with or without domain prefix', () => {
    for (const path of [
        '/',
        '/study',
        '/study/plan',
        '/d/system/study',
        '/dtoj/p',
        '/p/1001',
        '/problem',
        '/training',
        '/dtoj/training/python',
        '/dtoj/scratch/training',
        '/homework',
        '/classroom/123',
        '/courseware',
        '/record',
        '/contest',
        '/rank',
        '/dtoj/shop',
    ]) {
        assert.equal(isTrackRequiredPath(path), true, `expected ${path} to require track`);
    }
});

test('isTrackRequiredPath allows onboarding, auth, profile, inbox, api, and admin paths', () => {
    for (const path of [
        '/subject-track/pending',
        '/d/system/subject-track/pending',
        '/login',
        '/logout',
        '/register',
        '/user/12',
        '/home/messages',
        '/home/security',
        '/domain/tracks',
        '/domain/dashboard',
        '/api/foo',
        '/file/123',
    ]) {
        assert.equal(isTrackRequiredPath(path), false, `expected ${path} to be allowed`);
    }
});

test('normalizeApplicationNote trims, collapses whitespace, and caps length', () => {
    assert.equal(normalizeApplicationNote('  周六   韩老师班  ', 20), '周六 韩老师班');
    assert.equal(normalizeApplicationNote('abcdef', 4), 'abcd');
    assert.equal(normalizeApplicationNote(null, 20), '');
});
