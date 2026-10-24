import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

Object.assign(global, { Hydro: { model: {} } });
const { PERM, PRIV } = require('../src/model/builtin');
const { canReadAllRecordCodes, canViewSpecialRecord } = require('../src/lib/recordVisibility');

function makeUser(role = '学生', permissions: bigint[] = [], privileges: number[] = []) {
    const perms = new Set(permissions);
    const privs = new Set(privileges);
    return {
        role,
        hasPerm: (perm: bigint) => perms.has(perm),
        hasPriv: (priv: number) => privs.has(priv),
    };
}

describe('special record visibility', () => {
    it('allows the owner and administrators with all-record visibility to open special records', () => {
        assert.equal(canViewSpecialRecord(makeUser(), 12, 12), true);
        assert.equal(canViewSpecialRecord(makeUser('root'), 12, 34), true);
        assert.equal(canViewSpecialRecord(makeUser('custom', [PERM.PERM_VIEW_RECORD]), 12, 34), true);
    });

    it('allows explicit all-code permissions to override the owner-only restriction', () => {
        assert.equal(canViewSpecialRecord(makeUser('custom', [], [PRIV.PRIV_READ_RECORD_CODE]), 12, 34), true);
        assert.equal(canViewSpecialRecord(makeUser('custom', [PERM.PERM_READ_RECORD_CODE]), 12, 34), true);
        assert.equal(canReadAllRecordCodes(makeUser('custom', [PERM.PERM_READ_RECORD_CODE_ACCEPT])), false);
    });

    it('keeps special records private from other users without management access', () => {
        assert.equal(canViewSpecialRecord(makeUser(), 12, 34), false);
    });
});
