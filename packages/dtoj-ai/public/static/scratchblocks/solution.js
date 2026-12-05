(function () {
  // Older solutions express control bodies using indentation instead of “end”.
  function normalize(source) {
    var lines = source.replace(/\r/g, '').split('\n');
    var controls = [];
    var result = [];
    var explicitEnds = lines.some(function (line) { return /^(end|结束)$/.test(line.trim()); });
    lines.forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      var indent = raw.match(/^\s*/)[0].replace(/\t/g, '  ').length;
      if (/^(end|结束)$/.test(line)) {
        controls.pop();
        result.push('end');
        return;
      }
      while (!explicitEnds && controls.length && indent <= controls[controls.length - 1]
        && !(line === '否则' && indent === controls[controls.length - 1])) {
        result.push('end');
        controls.pop();
      }
      line = line.replace(/^当绿旗被点击$/, '当 @greenFlag 被点击')
        .replace(/\[([^\]]*)\](?= (?:背景|造型)$| 等待播完$)/g, function (match, value) {
          return / v$/.test(value) ? match : '[' + value + ' v]';
        })
        .replace(/^(播放声音) \[([^\]]*)\]$/, function (match, label, value) {
          return / v$/.test(value) ? match : label + ' [' + value + ' v]';
        })
        .replace(/^将 ([xy]) 坐标/, '将$1坐标')
        .replace(/键？/g, '键?');
      result.push(line);
      if (/^(重复执行|如果 .* 那么$)/.test(line)) controls.push(indent);
    });
    while (controls.length) {
      result.push('end');
      controls.pop();
    }
    return result.join('\n');
  }

  async function render() {
    var blocks = Array.from(document.querySelectorAll('.dtoj-solution-body pre > code, .problem-content pre > code.language-scratchblocks, .dtoj-wiki-content pre > code.language-scratchblocks, [data-scratch-feedback] pre > code.language-scratchblocks'))
      .filter(function (code) {
        return code.classList.contains('language-scratchblocks')
          || (code.classList.contains('language-text') && /当绿旗被点击/.test(code.textContent));
      });
    if (!blocks.length || !window.scratchblocks) return;
    var response = await fetch('/static/scratchblocks/zh-cn.json');
    if (!response.ok) return;
    scratchblocks.loadLanguages({ 'zh-cn': await response.json() });
    scratchblocks.appendStyles();
    blocks.forEach(function (code) {
      try {
        var container = document.createElement('div');
        container.className = 'scratch-solution-blocks';
        var sections = code.textContent.split(/(?=^\/\/ (?:舞台|角色)[^\n]*$)/m);
        sections.forEach(function (section) {
          if (!section.trim()) return;
          var title = section.match(/^\/\/ (.+)\n/);
          if (title) {
            var heading = document.createElement('h4');
            heading.textContent = title[1];
            container.appendChild(heading);
            section = section.slice(title[0].length);
          }
          var documentBlocks = scratchblocks.parse(normalize(section), { languages: ['zh-cn', 'en'], style: 'scratch3' });
          var svg = scratchblocks.render(documentBlocks, { style: 'scratch3', scale: 1 });
          svg.setAttribute('role', 'img');
          svg.setAttribute('aria-label', (title ? title[1] + '\n' : '') + section.trim());
          var scroll = document.createElement('div');
          scroll.style.overflowX = 'auto';
          scroll.style.padding = '8px 0 16px';
          scroll.appendChild(svg);
          container.appendChild(scroll);
        });
        var pre = code.parentElement;
        var toolbar = pre.parentElement;
        (toolbar.classList.contains('code-toolbar') ? toolbar : pre).replaceWith(container);
      } catch (error) {
        console.warn('Scratch solution rendering failed', error);
      }
    });
  }
  render().catch(function (error) {
    console.warn('Scratch solution renderer could not load', error);
  });
})();
