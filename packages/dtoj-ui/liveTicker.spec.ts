import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    formatLedgerTickerItem,
    recordCheer,
    sortAndBalanceTickerItems,
    type LiveTickerItem,
} from './liveTicker';

describe('dtoj-ui liveTicker', () => {
    it('formats crit first_ac as SSR purple highlight with problem link', () => {
        const item = formatLedgerTickerItem({
            _id: 'abc1',
            uid: 12,
            kind: 'first_ac',
            deltaBalance: 6,
            title: '首 AC 掉落 · 数字游戏（双倍暴击！）',
            meta: { pid: 1043, isCrit: true, baseAmount: 3 },
            createdAt: new Date('2026-12-08T10:00:00Z'),
        }, 'system', '林同学');
        assert.ok(item);
        assert.equal(item.tier, 'SSR');
        assert.equal(item.theme, 'purple');
        assert.equal(item.linkUrl, '/p/1043');
        assert.equal(item.linkText, '数字游戏');
        assert.equal(item.reward, '+6 💎');
    });

    it('formats domain-scoped promote_bonus and daily_checkin great fortune', () => {
        const promo = formatLedgerTickerItem({
            _id: 'abc2',
            uid: 15,
            kind: 'promote_bonus',
            deltaBalance: 20,
            title: '晋级「荣耀黄金」礼盒',
            createdAt: new Date('2026-12-08T10:05:00Z'),
        }, 'noi', '陈小宇');
        assert.ok(promo);
        assert.equal(promo.tier, 'SSR');
        assert.equal(promo.linkUrl, '/d/noi/diamond');
        assert.equal(promo.linkText, '「荣耀黄金」');

        const luck = formatLedgerTickerItem({
            _id: 'abc3',
            uid: 16,
            kind: 'daily_checkin',
            deltaBalance: 3,
            title: '每日学习签到 · 大吉',
            meta: { isGreat: true, fortuneLevel: '大吉' },
            createdAt: new Date('2026-12-08T10:06:00Z'),
        }, 'system', '许乐乐');
        assert.ok(luck);
        assert.equal(luck.tier, 'R');
        assert.equal(luck.linkUrl, '/study');
    });

    it('caps routine first_ac items at 4 so rare highlights are not drowned out', () => {
        const items: LiveTickerItem[] = [];
        for (let i = 0; i < 8; i++) {
            items.push({
                id: `ac:${i}`,
                tier: 'R',
                theme: 'green',
                tag: '💎 首AC掉钻',
                uid: i + 1,
                user: `U${i}`,
                textBefore: '首次通过',
                linkText: `P${i}`,
                linkUrl: `/p/${i}`,
                textAfter: '收获掉落',
                reward: '+2 💎',
                createdAt: 1000 + i * 10,
                cheers: 0,
            });
        }
        items.push({
            id: 'shop:1',
            tier: 'SSR',
            theme: 'gold',
            tag: '🎁 神秘商店',
            uid: 99,
            user: '欧皇',
            textBefore: '在神秘商店兑换了',
            linkText: '机械键盘',
            linkUrl: '/coin/shop',
            textAfter: '全站羡慕值拉满',
            reward: '稀缺兑换',
            createdAt: 500,
            cheers: 0,
        });
        const balanced = sortAndBalanceTickerItems(items, 16);
        assert.equal(balanced.filter((x) => x.tag === '💎 首AC掉钻').length, 4);
        assert.ok(balanced.some((x) => x.id === 'shop:1'));
    });

    it('deduplicates cheers per actor per event', () => {
        const first = recordCheer('system', 'ev_test_1', 'u:101');
        assert.equal(first.alreadyCheered, false);
        assert.equal(first.count, 1);
        const second = recordCheer('system', 'ev_test_1', 'u:101');
        assert.equal(second.alreadyCheered, true);
        assert.equal(second.count, 1);
        const third = recordCheer('system', 'ev_test_1', 'u:102');
        assert.equal(third.alreadyCheered, false);
        assert.equal(third.count, 2);
    });
});
