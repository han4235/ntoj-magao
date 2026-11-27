import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    compareJoycodeContestSummaries,
    drawRandomJoycodeLevels,
    type JoycodeCatalog,
    joycodeContestLaunchUrl,
    type JoycodeContestStudentProgress,
    resolveHydroOrigin,
    summarizeJoycodeContestStudent,
} from './joycodeCoursePure';

describe('joycode contest helpers', () => {
    it('builds safe Joycode contest SSO launch URLs', () => {
        const orig = process.env.JOYCODE_PUBLIC_URL;
        try {
            process.env.JOYCODE_PUBLIC_URL = 'https://joy.example.com';
            assert.equal(
                joycodeContestLaunchUrl('65f0a1b2c3d4e5f60718293a', 'system', 'ch01_s1_l1', 'python'),
                'https://joy.example.com/api/auth/oj/start?contestId=65f0a1b2c3d4e5f60718293a&domainId=system&levelId=ch01_s1_l1&lang=python',
            );
            assert.equal(
                joycodeContestLaunchUrl('65f0a1b2c3d4e5f60718293a', 'class_a', 'ch01_s1_l2'),
                'https://joy.example.com/api/auth/oj/start?contestId=65f0a1b2c3d4e5f60718293a&domainId=class_a&levelId=ch01_s1_l2',
            );
            assert.equal(
                joycodeContestLaunchUrl('not-object-id', 'system', 'ch01_s1_l1'),
                'https://joy.example.com/',
            );
            assert.equal(
                joycodeContestLaunchUrl('65f0a1b2c3d4e5f60718293a', 'bad/domain', 'ch01_s1_l1'),
                'https://joy.example.com/',
            );
            assert.equal(
                joycodeContestLaunchUrl('65f0a1b2c3d4e5f60718293a', 'system', '../bad'),
                'https://joy.example.com/',
            );
        } finally {
            if (orig === undefined) delete process.env.JOYCODE_PUBLIC_URL;
            else process.env.JOYCODE_PUBLIC_URL = orig;
        }
    });

    it('draws random levels filtered by chapter, language, exclusions, and count cap', () => {
        const catalog: JoycodeCatalog = {
            chapters: [
                {
                    chapterId: 'ch1',
                    title: '第一章',
                    order: 1,
                    sections: [{
                        sectionId: 's1',
                        title: '小节一',
                        order: 1,
                        levels: [
                            { levelId: 'l1', title: '关1', order: 1, languages: ['scratch', 'python'], minStarsToPass: 1 },
                            { levelId: 'l2', title: '关2', order: 2, languages: ['python', 'cpp'], minStarsToPass: 1 },
                        ],
                    }],
                },
                {
                    chapterId: 'ch2',
                    title: '第二章',
                    order: 2,
                    sections: [{
                        sectionId: 's2',
                        title: '小节二',
                        order: 1,
                        levels: [
                            { levelId: 'l3', title: '关3', order: 1, languages: ['scratch'], minStarsToPass: 1 },
                            { levelId: 'l4', title: '关4', order: 2, languages: ['cpp'], minStarsToPass: 2 },
                        ],
                    }],
                },
            ],
        };

        assert.deepEqual(
            drawRandomJoycodeLevels(catalog, {
                chapterIds: ['ch1'],
                count: 5,
                lang: 'python',
                rng: () => 0.99,
            }),
            ['l1', 'l2'],
        );

        assert.deepEqual(
            drawRandomJoycodeLevels(catalog, {
                chapterIds: ['ch1', 'ch2'],
                count: 10,
                lang: 'cpp',
                excludeIds: ['l2'],
                rng: () => 0.5,
            }),
            ['l4'],
        );

        assert.deepEqual(
            drawRandomJoycodeLevels(catalog, {
                count: 0,
            }),
            [],
        );
    });

    it('summarizes contest student progress ignoring 0-star levels', () => {
        const student: JoycodeContestStudentProgress = {
            linked: true,
            nickname: '小明',
            levels: {
                l1: {
                    bestStars: 3,
                    bestSteps: 8,
                    bestInstructions: 5,
                    bestElapsedSec: 42,
                    attempts: 2,
                    attempted: true,
                    lastPlayedAt: null,
                },
                l2: {
                    bestStars: 0,
                    bestSteps: 99,
                    bestInstructions: 99,
                    bestElapsedSec: 500,
                    attempts: 4,
                    attempted: true,
                    lastPlayedAt: null,
                },
                l3: {
                    bestStars: 2,
                    bestSteps: 12,
                    bestInstructions: 7,
                    bestElapsedSec: 90,
                    attempts: 1,
                    attempted: true,
                    lastPlayedAt: null,
                },
            },
        };

        assert.deepEqual(
            summarizeJoycodeContestStudent(101, ['l1', 'l2', 'l3', 'l4'], student),
            {
                uid: 101,
                totalStars: 5,
                totalSteps: 20,
                totalInstructions: 12,
                totalTimeSec: 132,
                solvedCount: 2,
            },
        );

        assert.deepEqual(
            summarizeJoycodeContestStudent(102, ['l1', 'l2'], null),
            {
                uid: 102,
                totalStars: 0,
                totalSteps: 0,
                totalInstructions: 0,
                totalTimeSec: 0,
                solvedCount: 0,
            },
        );
    });

    it('ranks summaries strictly by stars DESC -> steps ASC -> instructions ASC -> timeSec ASC', () => {
        const ranked = [
            // lowest: fewer stars
            { uid: 5, totalStars: 5, totalSteps: 10, totalInstructions: 5, totalTimeSec: 10, solvedCount: 2 },
            // 6 stars, more timeSec (same steps & instructions as #1)
            { uid: 2, totalStars: 6, totalSteps: 14, totalInstructions: 9, totalTimeSec: 120, solvedCount: 2 },
            // 6 stars, more instructions (faster timeSec cannot beat fewer instructions!)
            { uid: 3, totalStars: 6, totalSteps: 14, totalInstructions: 10, totalTimeSec: 5, solvedCount: 2 },
            // 6 stars, more steps (fewer instructions & faster timeSec cannot beat fewer steps!)
            { uid: 4, totalStars: 6, totalSteps: 15, totalInstructions: 3, totalTimeSec: 1, solvedCount: 2 },
            // top: 6 stars, 14 steps, 9 instructions, 60s
            { uid: 1, totalStars: 6, totalSteps: 14, totalInstructions: 9, totalTimeSec: 60, solvedCount: 2 },
        ].sort(compareJoycodeContestSummaries);

        assert.deepEqual(ranked.map((r) => r.uid), [1, 2, 3, 4, 5]);
        assert.equal(compareJoycodeContestSummaries(ranked[0], { ...ranked[0], uid: 9 }), 0);
    });

    it('resolves Hydro public origin safely when server.url defaults to "/"', () => {
        assert.equal(
            resolveHydroOrigin('/', '', '127.0.0.1:8899', 'http'),
            'https://mahao.anosm.com',
        );
        assert.equal(
            resolveHydroOrigin('/', 'https://oj.example.com/', '127.0.0.1:8899', 'http'),
            'https://oj.example.com',
        );
        assert.equal(
            resolveHydroOrigin('https://custom.example.com/', '', '127.0.0.1:8899', 'http'),
            'https://custom.example.com',
        );
        assert.equal(
            resolveHydroOrigin('/', '', 'mahao.anosm.com', 'https'),
            'https://mahao.anosm.com',
        );
    });
});
