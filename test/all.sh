#!/bin/bash
# 全套检查：构建 → 规则与 AI 单测 → 浏览器整局（各模式、手机、自己布阵、出局观战、无后台线程、动画中悔棋），四路并行
cd "$(dirname "$0")/.." && node tools/build.js || exit 1
export D=$(mktemp -d)
# 每行「序号名称|命令」，耗时长的排前面，谁先跑完谁领下一项
tr '\n' '\0' <<'EOF' | xargs -0 -P 4 -I{} bash -c 'n=${1%%|*}; ${1#*|} > "$D/$n" 2>&1; echo $? > "$D/$n.rc"' _ {}
4四人暗|node test/e2e.js 4 dark 3
8四人双明手机|node test/e2e.js 4 ally 2 phone
12四人暗横屏|node test/e2e.js 4 dark 2 wide
9双人明|node test/e2e.js 2 open 4
6四人全明|node test/e2e.js 4 open 3
7出局观战|env RANDOM=1 node test/e2e.js 4 dark 4
5双人暗手机|node test/e2e.js 2 dark 2 phone
10无线程|env NOWORKER=1 node test/e2e.js 4 open 1
11四人悔棋|node test/undo.js 4 6
3双人悔棋|node test/undo.js 2 10
2AI|node --test test/ai.test.js
13布阵四人|node test/setup.js 4
14布阵双人|node test/setup.js 2
15布阵四人手机|node test/setup.js 4 phone
16布阵双人手机|node test/setup.js 2 phone
17布阵横屏|node test/setup.js 4 wide
1规则|node --test test/engine.test.js
EOF
bad=0
for f in $(ls "$D" | grep -v rc$ | sort -n); do rc=$(cat "$D/$f.rc"); [ "$rc" = 0 ] || bad=1; echo "[$([ "$rc" = 0 ] && echo 通过 || echo 失败)] $f $(grep -E '^# (pass|fail)|"tag"|"undone"|"errs"|Error' "$D/$f" | tr '\n' ' ' | cut -c1-230)"; done
rm -r "$D"; exit $bad
