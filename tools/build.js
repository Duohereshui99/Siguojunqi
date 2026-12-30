/* 把 src/ 合成单个可离线运行的网页：node tools/build.js */
const fs = require('fs'), path = require('path');
const S = f => fs.readFileSync(path.join(__dirname, '../src', f), 'utf8');
const font = path.join(__dirname, '../src/title.woff2');
const put = (html, key, text) => { if (!html.includes(key)) throw new Error('缺少占位 ' + key); return html.replace(key, () => text.trimEnd()); };
let h = S('ui.html');
h = put(h, '/*@font*/', fs.existsSync(font)
  ? `/* 标题与棋子字体：站酷庆科黄油体子集。Copyright 2018 The ZCOOL QingKe HuangYou Project Authors (https://www.github.com/googlefonts/zcool-qingke-huangyou)，SIL Open Font License 1.1：http://scripts.sil.org/OFL */\n@font-face{font-family:"JQ Title";src:url(data:font/woff2;base64,${fs.readFileSync(font).toString('base64')}) format("woff2");font-display:block}` : '');
h = put(h, '/*@engine*/', S('engine.js'));
h = put(h, '/*@infer*/', S('infer.js'));
h = put(h, '/*@ai*/', S('ai.js'));
h = put(h, '/*@ui*/', S('ui.js'));
if (/<\/script/i.test(S('engine.js') + S('infer.js') + S('ai.js') + S('ui.js'))) throw new Error('脚本内含 </script');
fs.mkdirSync(path.join(__dirname, '../dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '../dist/index.html'), h);
console.log('dist/index.html', (h.length / 1024).toFixed(0) + ' KB');
