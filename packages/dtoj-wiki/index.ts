import { Context } from 'hydrooj';
import { DtojPageHandler } from 'dtoj-ui';
import { wikiGroups } from './data';

export { wikiGroups } from './data';

class DtojWikiHandler extends DtojPageHandler {
    async get() {
        const totalCount = wikiGroups.reduce((sum, g) => sum + g.cells.length, 0);
        this.view('dtoj_wiki', { groups: wikiGroups, totalCount });
    }
}

class DtojWikiArticleHandler extends DtojPageHandler {
    async get() {
        const id = String(this.args.slug || '');
        let hit: ((typeof wikiGroups)[number]['cells'][number] & { group: string }) | null = null;
        for (const group of wikiGroups) {
            const cell = group.cells.find((item) => item.id === id);
            if (cell) hit = { ...cell, group: group.title };
        }
        this.view('dtoj_wiki_article', hit || {
            title: '文章未找到',
            group: 'Wiki',
            summary: '这个条目不存在或已被移除。',
            content: '',
            source: '',
        });
    }
}

const titles = {
    dtoj_wiki: 'WIKI',
    dtoj_wiki_article: 'WIKI',
};

export async function apply(ctx: Context) {
    ctx.Route('wiki_main', '/wiki', DtojWikiHandler);
    ctx.Route('wiki_article', '/wiki/article/:slug', DtojWikiArticleHandler);
    ctx.Route('dtoj_wiki', '/yzy-wiki', DtojWikiHandler);
    ctx.Route('dtoj_wiki_article', '/yzy-wiki/:slug', DtojWikiArticleHandler);
    for (const lang of ['zh', 'zh_TW', 'en', 'kr']) {
        ctx.i18n.load(lang, titles);
    }
}
