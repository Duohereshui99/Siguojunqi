/* 把调校结果写回 src/ai.js：node tools/apply.js <dark2|dark4|open2|open4> <参数.json> */
const fs = require('fs'), path = require('path'), file = path.join(__dirname, '../src/ai.js');
const [key, json] = process.argv.slice(2), P = JSON.parse(fs.readFileSync(json, 'utf8')), n = x => +x.toPrecision(3);
const src = fs.readFileSync(file, 'utf8'), base = src.slice(src.indexOf('const BASE'), src.indexOf('const PARAMS'));
const text = '{ ' + Object.entries(P).filter(([k]) => new RegExp(`\\b${k}:`).test(base)).map(([k, v]) => `${k}: ${Array.isArray(v) ? '[' + v.map(n).join(', ') + ']' : n(v)}`).join(', ') + ' }';
const s = src, re = new RegExp(`/\\*${key}\\*/[\\s\\S]*?/\\*\\*/`);
if (!re.test(s)) throw new Error('找不到 ' + key);
fs.writeFileSync(file, s.replace(re, `/*${key}*/${text}/**/`));
console.log(key, text);
