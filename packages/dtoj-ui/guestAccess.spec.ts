import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isGuestHiddenNav, isGuestLoginRequiredPath } from './guestAccess';

describe('guest access rules', () => {
    it('requires login for problem bank, problem detail/files, training, homework, and classroom routes', () => {
        for (const path of [
            '/dtoj/p',
            '/p',
            '/p/6556',
            '/p/6556/file/bird.png',
            '/problem/random',
            '/training',
            '/training/python',
            '/training/scratch',
            '/homework',
            '/homework/65f000000000000000000001',
            '/classroom/65f000000000000000000001',
            '/study',
            '/study/mistakes',
        ]) {
            assert.equal(isGuestLoginRequiredPath(path), true, `expected login required for ${path}`);
        }
    });

    it('keeps home, contest, rank, login, storage signed links, and ppt prefix open to guest routing', () => {
        for (const path of [
            '/',
            '/contest',
            '/contest/65f000000000000000000001',
            '/rank',
            '/login',
            '/status',
            '/storage',
            '/ppt',
            '/ppt/',
            '/user/3',
        ]) {
            assert.equal(isGuestLoginRequiredPath(path), false, `expected guest allowed for ${path}`);
        }
    });

    it('hides problem bank, training, and homework nav items for guests while keeping home, contest, and rank', () => {
        assert.equal(isGuestHiddenNav('dtoj_problems'), true);
        assert.equal(isGuestHiddenNav('training_main'), true);
        assert.equal(isGuestHiddenNav('homework_main'), true);
        assert.equal(isGuestHiddenNav('dtoj_study'), true);
        assert.equal(isGuestHiddenNav('homepage'), false);
        assert.equal(isGuestHiddenNav('contest_main'), false);
        assert.equal(isGuestHiddenNav('dtoj_rank'), false);
    });
});
