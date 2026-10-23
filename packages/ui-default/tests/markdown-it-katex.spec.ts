import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import MarkdownIt from 'markdown-it';
import katexPlugin from '../backendlib/markdown-it-katex';

const markdown = new MarkdownIt().use(katexPlugin);
const longFormula = String.raw`\underbrace{(A_x - A_1)}_{\text{蓝队得分}} + \underbrace{(A_n - A_y)}_{\text{红队得分}}`;

describe('KaTeX Markdown rendering', () => {
    it('renders long display formulas on their own lines on the server', () => {
        const html = markdown.render(`总得分是：\n\n$$\n${longFormula}\n$$`);

        assert.match(html, /class="katex-display"/);
        assert.doesNotMatch(html, /\$\$/);
        assert.doesNotMatch(html, /katex-error/);
    });

    it('renders display formulas embedded in prose', () => {
        const html = markdown.render(`情况一：总得分是 $$${longFormula}$$。`);

        assert.match(html, /class="katex-display"/);
        assert.doesNotMatch(html, /\$\$/);
        assert.doesNotMatch(html, /katex-error/);
    });

    it('renders adjacent display formulas as separate equations', () => {
        const html = markdown.render('$$x = 1$$$$y = 2$$$$z = 3$$');

        assert.equal((html.match(/class="katex-display"/g) || []).length, 3);
        assert.doesNotMatch(html, /\$\$|katex-error/);
    });

    it('escapes ampersands inside text groups without breaking formulas', () => {
        const html = markdown.render(String.raw`$(\text{值},\ \text{& 短路次数},\ \text{| 短路次数})$`);

        assert.match(html, /class="katex"/);
        assert.doesNotMatch(html, /katex-error/);
    });

    it('keeps single-dollar formulas inline', () => {
        const html = markdown.render('总和为 $A_n - A_1$。');

        assert.match(html, /class="katex"/);
        assert.doesNotMatch(html, /class="katex-display"/);
    });
});
