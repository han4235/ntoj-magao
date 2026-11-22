import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    evaluateJoycodeLevel,
    hasPassedAllJoycodeLevels,
    type JoycodeCatalog,
    joycodeLangLabel,
    joycodeLevelLaunchUrl,
    type JoycodeStudentProgress,
    mergedJoycodeLang,
    mergedJoycodeLevels,
    normalizeJoycodeLang,
    parseJoycodeLevelIds,
    resolveJoycodeLevels,
} from './joycodeCoursePure';

describe('joycode course helpers', () => {
    it('parses, deduplicates, validates, and normalizes level IDs and languages', () => {
        assert.deepEqual(
            parseJoycodeLevelIds(' ch01_s1_l1，ch01_s1_l2, ../evil, ch01_s1_l1  ch02-1 '),
            ['ch01_s1_l1', 'ch01_s1_l2', 'ch02-1'],
        );
        assert.deepEqual(
            parseJoycodeLevelIds(['lv_1', 'bad id', 'lv_2', 'lv_1']),
            ['lv_1', 'lv_2'],
        );
        assert.equal(normalizeJoycodeLang('PYTHON'), 'python');
        assert.equal(normalizeJoycodeLang('ruby'), '');
        assert.equal(joycodeLangLabel('scratch'), '图形化');
        assert.equal(joycodeLangLabel('cpp'), 'C++');
        assert.equal(joycodeLangLabel(''), '任意语言');
    });

    it('builds safe Joycode SSO launch URLs', () => {
        const orig = process.env.JOYCODE_PUBLIC_URL;
        try {
            process.env.JOYCODE_PUBLIC_URL = 'https://joy.example.com';
            assert.equal(
                joycodeLevelLaunchUrl('ch05_s2_l3', 'python'),
                'https://joy.example.com/api/auth/oj/start?levelId=ch05_s2_l3&lang=python',
            );
            assert.equal(
                joycodeLevelLaunchUrl('ch05_s2_l3', ''),
                'https://joy.example.com/api/auth/oj/start?levelId=ch05_s2_l3',
            );
            assert.equal(joycodeLevelLaunchUrl('../bad', 'python'), 'https://joy.example.com/');

            process.env.JOYCODE_PUBLIC_URL = 'http://insecure.example.com';
            assert.equal(
                joycodeLevelLaunchUrl('ch01_1', 'scratch'),
                'https://joycode.anosm.com/api/auth/oj/start?levelId=ch01_1&lang=scratch',
            );
        } finally {
            if (orig === undefined) delete process.env.JOYCODE_PUBLIC_URL;
            else process.env.JOYCODE_PUBLIC_URL = orig;
        }
    });

    it('resolves catalog metadata with fallback for missing levels', () => {
        const catalog: JoycodeCatalog = {
            chapters: [
                {
                    chapterId: 'ch1',
                    title: '极地启程',
                    order: 1,
                    sections: [
                        {
                            sectionId: 's1',
                            title: '认识指令',
                            order: 1,
                            levels: [
                                {
                                    levelId: 'lv1',
                                    title: '向前一步',
                                    order: 1,
                                    languages: ['scratch', 'python'],
                                    minStarsToPass: 2,
                                },
                            ],
                        },
                    ],
                },
            ],
        };
        const resolved = resolveJoycodeLevels(['lv1', 'missing_lv'], catalog);
        assert.equal(resolved.length, 2);
        assert.equal(resolved[0].title, '向前一步');
        assert.equal(resolved[0].chapterTitle, '极地启程');
        assert.equal(resolved[0].minStarsToPass, 2);
        assert.equal(resolved[0].missing, undefined);
        assert.equal(resolved[1].title, 'missing_lv');
        assert.equal(resolved[1].missing, true);
    });

    it('evaluates student progress across any-language and language-specific requirements', () => {
        assert.deepEqual(evaluateJoycodeLevel(null, 'lv1'), {
            linked: false,
            passed: false,
            attempted: false,
            stars: 0,
            threshold: 1,
            lastPlayedAt: null,
            clearedLanguages: [],
        });

        const student: JoycodeStudentProgress = {
            linked: true,
            nickname: '测试同学',
            levels: {
                lv1: {
                    bestStars: 3,
                    passed: true,
                    attempted: true,
                    lastPlayedAt: '2026-11-22T01:00:00Z',
                    clearedLanguages: ['scratch'],
                    langs: {
                        scratch: { bestStars: 3, attempts: 1, passed: true, lastPlayedAt: '2026-11-22T01:00:00Z' },
                        python: { bestStars: 1, attempts: 2, passed: false, lastPlayedAt: '2026-11-22T01:10:00Z' },
                        cpp: { bestStars: 0, attempts: 0, passed: false, lastPlayedAt: null },
                    },
                },
                lv2: {
                    bestStars: 2,
                    passed: true,
                    attempted: true,
                    lastPlayedAt: '2026-11-22T02:00:00Z',
                    clearedLanguages: ['python'],
                    langs: {
                        scratch: { bestStars: 0, attempts: 0, passed: false, lastPlayedAt: null },
                        python: { bestStars: 2, attempts: 1, passed: true, lastPlayedAt: '2026-11-22T02:00:00Z' },
                        cpp: { bestStars: 0, attempts: 0, passed: false, lastPlayedAt: null },
                    },
                },
            },
        };

        const anyLang = evaluateJoycodeLevel(student, 'lv1', '');
        assert.equal(anyLang.passed, true);
        assert.equal(anyLang.stars, 3);
        assert.deepEqual(anyLang.clearedLanguages, ['scratch']);

        const pyOnly = evaluateJoycodeLevel(student, 'lv1', 'python', 2);
        assert.equal(pyOnly.passed, false);
        assert.equal(pyOnly.attempted, true);
        assert.equal(pyOnly.stars, 1);

        const cppUnused = evaluateJoycodeLevel(student, 'lv1', 'cpp', 1);
        assert.equal(cppUnused.attempted, false);
        assert.equal(cppUnused.lastPlayedAt, null);

        assert.equal(hasPassedAllJoycodeLevels(student, ['lv1', 'lv2'], ''), true);
        assert.equal(hasPassedAllJoycodeLevels(student, ['lv1', 'lv2'], 'python'), false);
        assert.equal(hasPassedAllJoycodeLevels(student, ['lv2'], 'python'), true);
        assert.equal(hasPassedAllJoycodeLevels(student, [], 'cpp'), true);
    });

    it('merges Joycode levels and relaxes conflicting language restrictions', () => {
        assert.deepEqual(
            mergedJoycodeLevels([
                { joycodeLevels: ['a', 'b'] },
                { joycodeLevels: ['b', 'c'] },
            ]),
            ['a', 'b', 'c'],
        );
        assert.equal(mergedJoycodeLang([{ joycodeLang: 'python' }, { joycodeLang: '' }]), 'python');
        assert.equal(mergedJoycodeLang([{ joycodeLang: 'python' }, { joycodeLang: 'cpp' }]), '');
        assert.equal(mergedJoycodeLang([{ joycodeLang: 'python' }, { joycodeLang: 'python' }]), 'python');
    });
});
