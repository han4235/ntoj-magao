import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scratchCourses, scratchLessonCount } from './scratchCatalog';

test('Scratch courses preserve the verified source order and lesson counts', () => {
    assert.deepEqual(scratchCourses.map((course) => course.title), [
        '蓝色星球2.0', '蓝色星球', '多彩世界2.0', '创想乐园',
    ]);
    assert.deepEqual(scratchCourses.map((course) => [course.stages.length, scratchLessonCount(course)]), [
        [2, 12], [6, 40], [6, 40], [6, 42],
    ]);
    assert.equal(scratchCourses[0].stages[0].lessons[0].title, '拼图挑战');
    const adventure = scratchCourses[1].stages[0].lessons[0];
    assert.equal(adventure.title, '探险之旅');
    assert.equal(adventure.steps?.length, 4);
    assert.equal(adventure.outcomes?.length, 2);
    assert.equal(scratchCourses[0].stages[1].lessons.at(-1)?.title, '落叶挑战');
    assert.match(scratchCourses[0].sourceNote || '', /统计差异待源站确认/);
});

test('Scratch curriculum excludes the pending retirement and hardware packages', () => {
    assert.equal(scratchCourses.some((course) => course.title.includes('待下架')), false);
    assert.equal(scratchCourses.some((course) => course.title === '光影小创客'), false);
});
