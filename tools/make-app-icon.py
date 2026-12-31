"""用用户提供的图标原图生成 MediaScope 桌面版图标（.ico 多尺寸 + 窗口 PNG + 界面 Logo PNG）。

用法：python tools/make-app-icon.py [源图路径]
默认源图：优先 assets/icon-source.jpg（用户最新提供的图片），否则 assets/icon-source.png（早先的透明背景 PNG）。
- 透明背景 PNG：把原图完整放入圆角方形内，底色使用与原图协调的柔和浅蓝白渐变并加细描边；
- 不透明整图（如 JPEG 插画）：直接以原图铺满圆角方形（居中裁切为正方形），保留原图所有细节。
"""
import os, sys
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if len(sys.argv) > 1:
    SRC = sys.argv[1]
else:
    jpg = os.path.join(ROOT, "assets", "icon-source.jpg")
    SRC = jpg if os.path.exists(jpg) else os.path.join(ROOT, "assets", "icon-source.png")
ELECTRON = os.path.join(ROOT, "electron")
WEB_DESKTOP = os.path.join(ROOT, "src", "web", "desktop")
os.makedirs(ELECTRON, exist_ok=True)
os.makedirs(WEB_DESKTOP, exist_ok=True)

MASTER = 1024


def make_master():
    src_img = Image.open(SRC)
    art = src_img.convert("RGBA")
    S = MASTER
    radius = int(S * 0.235)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=radius, fill=255)

    alpha_lo = art.getchannel("A").getextrema()[0]
    if alpha_lo >= 250:
        # 不透明整图：居中裁切为正方形后铺满圆角方形（不额外加边距，保留原图内容）
        w, h = art.size
        side = min(w, h)
        left = (w - side) // 2
        top = (h - side) // 2
        art = art.crop((left, top, left + side, top + side)).resize((S, S), Image.LANCZOS)
        bg = art
    else:
        # 透明背景抠图：放进柔和浅蓝白渐变圆角底板
        art.thumbnail((MASTER, MASTER), Image.LANCZOS)
        bg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        grad = Image.new("RGB", (S, S))
        gp = grad.load()
        c0, c1, c2 = (244, 248, 255), (228, 238, 255), (214, 226, 255)
        for y in range(S):
            for x in range(S):
                u = (x + y) / (2.0 * S)
                v = x / float(S)
                t = min(1.0, max(0.0, u))
                r = int(c0[0] + (c1[0] - c0[0]) * t)
                g = int(c0[1] + (c1[1] - c0[1]) * t)
                b = int(c0[2] + (c1[2] - c0[2]) * t)
                wgt = max(0.0, v - 0.45) * 0.35
                r = int(r + (c2[0] - r) * wgt)
                g = int(g + (c2[1] - g) * wgt)
                b = int(b + (c2[2] - b) * wgt)
                gp[x, y] = (r, g, b)
        bg.paste(grad.convert("RGBA"), (0, 0), mask)
        pad = int(S * 0.04)
        inner = S - 2 * pad
        art2 = art.copy()
        art2.thumbnail((inner, inner), Image.LANCZOS)
        ox = (S - art2.width) // 2
        oy = (S - art2.height) // 2 + int(S * 0.01)
        bg.alpha_composite(art2, (ox, oy))

    # 轻微内描边（高光边），使图标边缘更干净
    border = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(border).rounded_rectangle((2, 2, S - 3, S - 3), radius=radius - 1, outline=(255, 255, 255, 100), width=max(2, int(S * 0.006)))
    bg = bg.convert("RGBA")
    bg.alpha_composite(border)

    # 用圆角蒙版裁切整体，保证四角透明
    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    out.paste(bg, (0, 0), mask)
    return out


def save_all(master):
    # Electron 窗口图标 PNG（256）与界面内 Logo（128 / 256）
    master.resize((256, 256), Image.LANCZOS).save(os.path.join(ELECTRON, "icon.png"), "PNG", optimize=True)
    master.resize((256, 256), Image.LANCZOS).save(os.path.join(WEB_DESKTOP, "app-icon.png"), "PNG", optimize=True)
    master.resize((128, 128), Image.LANCZOS).save(os.path.join(WEB_DESKTOP, "app-icon-128.png"), "PNG", optimize=True)
    # 启动器 exe 图标（.ico 多尺寸）
    ico = os.path.join(ELECTRON, "icon.ico")
    master.save(ico, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("wrote", os.path.relpath(ico, ROOT))
    for p in ["electron/icon.png", "src/web/desktop/app-icon.png", "src/web/desktop/app-icon-128.png"]:
        print("wrote", p, os.path.getsize(os.path.join(ROOT, p)), "bytes")


if __name__ == "__main__":
    m = make_master()
    save_all(m)
