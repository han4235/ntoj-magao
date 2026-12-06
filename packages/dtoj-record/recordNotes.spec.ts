import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    buildRecordNoteAiPrompt,
    buildRecordNoteNotifications,
    canDeleteRecordNote,
    canTeacherAnnotateStudent,
    canViewRecordNotes,
    isAnnotatableRecord,
    isPreviewableImageFilename,
    RECORD_GENERATE_HEX,
    RECORD_PRETEST_HEX,
    resolveRecordOrigin,
} from './recordNoteRules';

describe('recordNoteRules: origin and annotatability', () => {
    it('allows problem, training, and non-homework contest records', () => {
        assert.equal(resolveRecordOrigin({ uid: 10 }), 'problem');
        assert.equal(isAnnotatableRecord({ uid: 10 }), true);

        assert.equal(resolveRecordOrigin({ uid: 10, submissionOrigin: 'problem' }), 'problem');
        assert.equal(isAnnotatableRecord({ uid: 10, submissionOrigin: 'problem' }), true);

        assert.equal(resolveRecordOrigin({ uid: 10, submissionOrigin: 'training' }), 'training');
        assert.equal(isAnnotatableRecord({ uid: 10, submissionOrigin: 'training' }), true);

        assert.equal(resolveRecordOrigin({ uid: 10, submissionTrainingId: 'tr1' }), 'training');
        assert.equal(isAnnotatableRecord({ uid: 10, submissionTrainingId: 'tr1' }), true);

        assert.equal(resolveRecordOrigin({ uid: 10, contest: '65f000000000000000000001' }, { rule: 'oi' }), 'contest');
        assert.equal(isAnnotatableRecord({ uid: 10, contest: '65f000000000000000000001' }, { rule: 'oi' }), true);
    });

    it('excludes homework, classroom, pretest, generate, hack, unknown contest, and invalid uid', () => {
        assert.equal(resolveRecordOrigin({ uid: 10, submissionOrigin: 'homework' }), 'homework');
        assert.equal(isAnnotatableRecord({ uid: 10, submissionOrigin: 'homework' }), false);

        assert.equal(resolveRecordOrigin({ uid: 10, contest: '65f000000000000000000002' }, { rule: 'homework' }), 'homework');
        assert.equal(isAnnotatableRecord({ uid: 10, contest: '65f000000000000000000002' }, { rule: 'homework' }), false);

        assert.equal(resolveRecordOrigin({ uid: 10, submissionOrigin: 'classroom' }), 'classroom');
        assert.equal(isAnnotatableRecord({ uid: 10, submissionOrigin: 'classroom' }), false);

        assert.equal(resolveRecordOrigin({ uid: 10, submissionClassroomId: 'cls1' }), 'classroom');
        assert.equal(isAnnotatableRecord({ uid: 10, submissionClassroomId: 'cls1' }), false);

        assert.equal(resolveRecordOrigin({ uid: 10, contest: RECORD_PRETEST_HEX }), 'excluded');
        assert.equal(isAnnotatableRecord({ uid: 10, contest: RECORD_PRETEST_HEX }), false);

        assert.equal(resolveRecordOrigin({ uid: 10, contest: RECORD_GENERATE_HEX }), 'excluded');
        assert.equal(isAnnotatableRecord({ uid: 10, contest: RECORD_GENERATE_HEX }), false);

        assert.equal(resolveRecordOrigin({ uid: 10, hackTarget: '65f000000000000000000009' }), 'excluded');
        assert.equal(isAnnotatableRecord({ uid: 10, hackTarget: '65f000000000000000000009' }), false);

        // Missing contestDoc when contest ObjectId is set must not falsely classify deleted homework as problem.
        assert.equal(resolveRecordOrigin({ uid: 10, contest: '65f000000000000000000003' }, null), 'unknown');
        assert.equal(isAnnotatableRecord({ uid: 10, contest: '65f000000000000000000003' }, null), false);

        assert.equal(isAnnotatableRecord({ uid: 0 }), false);
    });
});

describe('recordNoteRules: permissions and visibility', () => {
    it('restricts annotation and viewing to student owner and managing teachers/admins', () => {
        const teacherScope = new Set([101, 102]);
        assert.equal(canTeacherAnnotateStudent(2, 101, 'all'), true);
        assert.equal(canTeacherAnnotateStudent(3, 101, teacherScope), true);
        assert.equal(canTeacherAnnotateStudent(3, 103, teacherScope), false);
        assert.equal(canTeacherAnnotateStudent(101, 101, null), false);

        // Student owner can view own notes; other students cannot.
        assert.equal(canViewRecordNotes(101, 101, null), true);
        assert.equal(canViewRecordNotes(102, 101, null), false);
        // Managing teacher and admin can view; unrelated teacher cannot.
        assert.equal(canViewRecordNotes(3, 101, teacherScope), true);
        assert.equal(canViewRecordNotes(3, 103, teacherScope), false);
        assert.equal(canViewRecordNotes(2, 103, 'all'), true);
    });

    it('allows note deletion only for author with teacher perm or group admin', () => {
        assert.equal(canDeleteRecordNote(2, 3, true, true), true);
        assert.equal(canDeleteRecordNote(3, 3, false, true), true);
        assert.equal(canDeleteRecordNote(4, 3, false, true), false);
        assert.equal(canDeleteRecordNote(3, 3, false, false), false);
        assert.equal(canDeleteRecordNote(0, 3, true, true), false);
    });

    it('only marks safe raster images as inline previewable', () => {
        assert.equal(isPreviewableImageFilename('trace.png'), true);
        assert.equal(isPreviewableImageFilename('SHOT.JPEG'), true);
        assert.equal(isPreviewableImageFilename('hint.webp'), true);
        assert.equal(isPreviewableImageFilename('demo.gif'), true);
        assert.equal(isPreviewableImageFilename('xss.svg'), false);
        assert.equal(isPreviewableImageFilename('page.html'), false);
        assert.equal(isPreviewableImageFilename('notes.pdf'), false);
    });
});

describe('recordNoteRules: AI prompt builder', () => {
    it('builds AC programming review prompt without homework verdict prefix', () => {
        const prompt = buildRecordNoteAiPrompt({
            title: '凯撒密码',
            judgeStatus: 'AC',
            isAccepted: true,
            score: 100,
            timeText: '37ms',
            memoryText: '652 KiB',
            statement: '输入字符串后移位输出',
            language: 'C++11(O2)',
            isObjective: false,
            expectedAnswers: null,
            submission: 'int main(){ return 0; }',
        });
        assert.match(prompt, /做得好的地方/);
        assert.match(prompt, /可优化与规范建议/);
        assert.match(prompt, /不要输出「建议结论：通过\/需订正」/);
        assert.match(prompt, /AC · 得分 100 · 用时 37ms · 内存 652 KiB/);
    });

    it('builds WA programming and Scratch prompts properly', () => {
        const waPrompt = buildRecordNoteAiPrompt({
            title: '不同的邻居',
            judgeStatus: 'WA',
            isAccepted: false,
            score: 10,
            statement: '判断相邻元素是否不同',
            language: 'C++11(O2)',
            isObjective: false,
            expectedAnswers: null,
            submission: 'int main(){}',
        });
        assert.match(waPrompt, /问题定位与代码注释/);
        assert.match(waPrompt, /修改建议/);

        const scratchPrompt = buildRecordNoteAiPrompt({
            title: '小猫走路',
            judgeStatus: 'WA',
            isAccepted: false,
            statement: '让小猫移动 10 步',
            language: 'Scratch 3',
            isScratch: true,
            isObjective: false,
            expectedAnswers: null,
            submission: 'when green flag clicked',
        });
        assert.match(scratchPrompt, /scratchblocks/);
    });

    it('builds objective problem prompt with expected answers', () => {
        const prompt = buildRecordNoteAiPrompt({
            title: 'GESP 一级理论',
            judgeStatus: 'WA',
            isAccepted: false,
            score: 80,
            statement: '第 1 题...',
            language: 'objective',
            isObjective: true,
            expectedAnswers: { '1': 'A' },
            submission: '{"1":"B"}',
        });
        assert.match(prompt, /标准答案（已去除分值）：\{"1":"A"\}/);
        assert.match(prompt, /提交答案：/);
    });
});

describe('recordNoteRules: notification builder', () => {
    it('builds site message and WeChat qa notice pointing to #record-notes', () => {
        const built = buildRecordNoteNotifications({
            domainId: 'system',
            rid: '69a000000000000000000001',
            teacherUid: 3,
            teacherName: '韩老师',
            studentUid: 42,
            studentName: '赵奕玮',
            problemLabel: '凯撒密码',
            noteContent: '代码很简洁，注意 `char` 溢出边界处理。',
            now: new Date('2026-12-06T12:30:00Z'),
        });
        assert.ok(built.site);
        assert.equal(built.site.from, 3);
        assert.deepEqual(built.site.to, [42]);
        assert.equal(built.site.body.url, '/record/69a000000000000000000001#record-notes');
        assert.deepEqual(built.site.body.params, ['韩老师', '凯撒密码', '代码很简洁，注意 `char` 溢出边界处理。']);
        assert.equal(built.wechat.length, 1);
        assert.equal(built.wechat[0].kind, 'qa');
        assert.equal(built.wechat[0].thing5, '提交批注：凯撒密码');
        assert.equal(
            built.wechat[0].url,
            'https://mahao.anosm.com/wechat/enter?next=%2Frecord%2F69a000000000000000000001%23record-notes',
        );
    });

    it('handles non-system domain prefix, attachment-only notes, and skips self-notes', () => {
        const domainBuilt = buildRecordNoteNotifications({
            domainId: 'classA',
            rid: '69a000000000000000000002',
            teacherUid: 3,
            teacherName: '韩老师',
            studentUid: 42,
            studentName: '高绎辰',
            problemLabel: '不同的邻居',
            noteContent: '',
            hasAttachments: true,
        });
        assert.equal(domainBuilt.site?.body.url, '/d/classA/record/69a000000000000000000002#record-notes');
        assert.equal(domainBuilt.site?.body.params[2], '附有图片/附件，请点击查看详情');

        const selfBuilt = buildRecordNoteNotifications({
            domainId: 'system',
            rid: '69a000000000000000000003',
            teacherUid: 3,
            teacherName: '韩老师',
            studentUid: 3,
            studentName: '韩老师',
            problemLabel: '测试题',
            noteContent: '自测备注',
        });
        assert.equal(selfBuilt.site, null);
        assert.equal(selfBuilt.wechat.length, 0);
    });
});
