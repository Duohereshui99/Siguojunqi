"""从站酷庆科黄油体（SIL OFL 1.1）裁出标题与棋子用到的字：python3 tools/font.py <原字体.ttf>"""
import re, sys, pathlib
from fontTools import subset, ttLib
src = pathlib.Path(__file__).parent.parent / 'src'
html, js = (src / 'ui.html').read_text('utf8'), (src / 'ui.js').read_text('utf8')
# 凡是会用标题字体显示的文字：棋子、方名、标题、弹窗标题、提示横幅
text = '司令军长师长旅长团长营长连长排长工兵炸弹地雷军旗行营大本营红蓝黄绿方你盟友对手我暗子一子 '
text += ''.join(re.findall(r'<h[123][^>]*>([^<]*)<', html)) + '开战结束这一局？我方出局'
text += ''.join(re.findall(r"say\((.*)", js)) + ''.join(re.findall(r"(?:endT|askT).*", js)) + ''.join(re.findall(r"out\.push\(.*", js))
text += '思考中轮到你走赢了输和棋第步共参谋推演'
chars = ''.join(sorted(set(c for c in text if ord(c) > 0x2000)))  # 数字与西文不用这套字：它的 7 像 1
opt = subset.Options(); opt.flavor = 'woff2'; opt.layout_features = []; opt.name_IDs = []; opt.hinting = False; opt.desubroutinize = True
f = subset.load_font(sys.argv[1], opt)
s = subset.Subsetter(opt); s.populate(text=chars); s.subset(f)
subset.save_font(f, str(src / 'title.woff2'), opt)
print(len(chars), '字', (src / 'title.woff2').stat().st_size // 1024, 'KB')
