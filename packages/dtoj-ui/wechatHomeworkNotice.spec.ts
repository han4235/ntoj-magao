import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
    classFromAssign, classFromTitle, courseField, jumpURL, problemField, thingText,
} from './wechatHomeworkFields';

test('thing fields count unicode characters and never stay empty', () => {
    assert.equal(thingText(''), '—');
    assert.equal(thingText('  \n '), '—');
    assert.equal(thingText('循环结构'), '循环结构');
    const wide = '测'.repeat(21);
    const got = thingText(wide);
    assert.equal(Array.from(got).length, 20);
    assert.equal(Buffer.byteLength(got), 60);
    assert.equal(thingText(`测${'a'.repeat(30)}`), `测${'a'.repeat(19)}`);
});

test('course field uses the middle homework title, or the lesson title as given', () => {
    assert.equal(courseField('王老师 · 循环结构 · 初一1班'), '循环结构');
    assert.equal(courseField('王老师 · 只有两段'), '只有两段');
    assert.equal(courseField('课堂练习：排序', true), '课堂练习：排序');
    assert.equal(courseField(''), '—');
});

test('problem field keeps the outcome prefix only when the whole value fits', () => {
    assert.equal(problemField('求和', 'accepted'), '【通过】求和');
    assert.equal(problemField('订正题', 'revise'), '【需订正】订正题');
    assert.equal(problemField('求和', 'submitted'), '【已提交】求和');
    assert.equal(problemField('', 'accepted'), '【通过】');
    const long = '题'.repeat(20);
    assert.equal(problemField(long, 'accepted'), long);
    assert.equal(Array.from(problemField(long, 'revise')).length, 20);
});

test('class is the student group named in the assignment', () => {
    assert.equal(classFromAssign(['初一1班', '16'], ['初一1班', '16']), '初一1班');
    assert.equal(classFromAssign(['16'], ['16']), '');
    assert.equal(classFromAssign(['初一2班'], ['初一1班']), '');
});

test('class can also come from the audience part of the homework title', () => {
    assert.equal(classFromTitle('王老师 · 循环结构 · 初一1班'), '初一1班');
    assert.equal(classFromTitle('王老师 · 循环结构 · 全体'), '');
    assert.equal(classFromTitle('课堂练习：排序'), '');
});

test('jump url stays on the public site', () => {
    assert.equal(
        jumpURL('/homework/abc#problem-3'),
        'https://mahao.anosm.com/homework/abc#problem-3',
    );
    assert.equal(
        jumpURL('https://mahao.anosm.com/homework/classroom/abc#problem-3'),
        'https://mahao.anosm.com/homework/classroom/abc#problem-3',
    );
});
