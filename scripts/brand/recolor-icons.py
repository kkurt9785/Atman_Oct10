# 잇닿 아이콘·스플래시·미리보기 그림을 기본색 A(남보라 통합, 2026-12-22)로 다시 칠한다 — 모양·여백·크기·투명은 그대로, 색만 바꾼다.
# 사용: python3 scripts/brand/recolor-icons.py          (옛 파랑 그림이 아니면 그 파일은 건너뛴다 → 여러 번 돌려도 안전)
#       python3 scripts/brand/recolor-icons.py --check  (바꿀 파일 목록만)
# 방식: 옛 그림의 각 화소를 '옛 색 2~3개의 섞임'으로 풀어(가장자리 계단 방지 비율 그대로) 새 색으로 다시 섞는다.
#   근무자 아이콘(파랑 바탕 + 흰·반투명 흰 네모) → 바탕 #4A2FD0→#1C1250 대각선(왼쪽 위→오른쪽 아래) + 흰 모양 그대로
#   단기 아이콘(검정 바탕 + 파랑 네모 + 흰 네모) → 바탕 #1C1250 + 피치 #FFB59E(어두운 면 위 강조) + 흰 네모
#   관리자 아이콘(흰 바탕 + 파랑 네모 + 검정 네모) → 흰 바탕 + #4A2FD0 + #1C1250
#   설치·초대·옛 미리보기 그림(글자 섞인 그림) → 파랑 계열 색상만 남보라 쪽으로 돌림(회색·검정·흰색은 그대로)
# 카톡 미리보기 intro-*.png 는 scripts/make-og-intro.mjs, 관리자 og/demo.png 는 scripts/make_admin_demo_og.py 로 다시 만든다(이 스크립트가 바꾼 icon-192·icon-512 를 읽음 → 이 스크립트 먼저).
import os, sys
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HEX = lambda h: np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float64)

PRIMARY, DEEP, PEACH = HEX('#4A2FD0'), HEX('#1C1250'), HEX('#FFB59E')
WHITE = HEX('#FFFFFF')
OLD_BLUE, OLD_INK, OLD_GIG_BLUE = HEX('#3182F6'), HEX('#191F28'), HEX('#4D8DFF')

WORKER_ICONS = [
    'apps/worker-web/public/icon-72.png', 'apps/worker-web/public/icon-180.png', 'apps/worker-web/public/icon-192.png',
    'apps/worker-web/public/icon-512.png', 'apps/worker-web/public/icon-512-maskable.png', 'apps/worker-web/public/apple-touch-icon.png',
    'apps/worker-web/public/favicon.ico', 'apps/worker-android/store_icon.png',
] + [f'apps/worker-android/app/src/main/res/mipmap-{d}/{n}.png' for d in ('mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi') for n in ('ic_launcher', 'ic_maskable')] \
  + [f'apps/worker-android/app/src/main/res/drawable-{d}/{n}.png' for d in ('mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi') for n in ('splash', 'shortcut_0', 'shortcut_1')]
GIG_ICONS = ['apps/worker-web/public/gig-icon-180.png', 'apps/worker-web/public/gig-icon-192.png', 'apps/worker-web/public/gig-icon-512.png']
ADMIN_ICONS = ['apps/admin-web/public/icon-72.png', 'apps/admin-web/public/icon-180.png', 'apps/admin-web/public/icon-192.png',
               'apps/admin-web/public/icon-512.png', 'apps/admin-web/public/apple-touch-icon.png', 'apps/admin-web/public/favicon.ico']
HUE_PICTURES = ['apps/worker-web/public/og-image.png', 'apps/worker-web/public/og/invite.png', 'apps/worker-web/public/og/install.png']


def gradient(h, w):
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    t = ((x + y) / max(1, (w - 1) + (h - 1)))[..., None]
    return PRIMARY * (1 - t) + DEEP * t


def unmix(rgb, colors):
    """rgb(h,w,3) 를 colors[0..n-1] 의 섞임 비율(h,w,n)로 푼다(합 1, 0 이상)."""
    base = colors[-1]
    m = np.stack([c - base for c in colors[:-1]], axis=1)  # 3 x (n-1)
    d = (rgb - base).reshape(-1, 3)
    coef, *_ = np.linalg.lstsq(m, d.T, rcond=None)
    coef = np.clip(coef.T, 0, 1)
    s = coef.sum(axis=1, keepdims=True)
    coef = coef / np.maximum(s, 1)
    last = 1 - coef.sum(axis=1, keepdims=True)
    return np.concatenate([coef, last], axis=1).reshape(rgb.shape[0], rgb.shape[1], len(colors))


def has_color(rgba, color, min_share=0.03):
    a = rgba[..., 3] > 200
    near = (np.abs(rgba[..., :3] - color).max(axis=-1) < 12) & a
    return near.sum() / max(1, a.sum()) >= min_share


def recolor_frame(im, kind):
    arr = np.asarray(im.convert('RGBA')).astype(np.float64)
    rgb, alpha = arr[..., :3], arr[..., 3:]
    h, w = rgb.shape[:2]
    if kind == 'worker':
        if not has_color(arr, OLD_BLUE): return None
        k = unmix(rgb, [OLD_BLUE, WHITE])
        out = gradient(h, w) * k[..., 0:1] + WHITE * k[..., 1:2]
    elif kind == 'gig':
        if not has_color(arr, OLD_INK): return None
        k = unmix(rgb, [OLD_INK, OLD_GIG_BLUE, WHITE])
        out = DEEP * k[..., 0:1] + PEACH * k[..., 1:2] + WHITE * k[..., 2:3]
    elif kind == 'admin':
        if not has_color(arr, OLD_BLUE): return None
        k = unmix(rgb, [OLD_INK, OLD_BLUE, WHITE])
        out = DEEP * k[..., 0:1] + PRIMARY * k[..., 1:2] + WHITE * k[..., 2:3]
    elif kind == 'hue':
        if not (has_color(arr, OLD_BLUE, 0.002) or has_color(arr, HEX('#1B64DA'), 0.002)): return None
        out = hue_shift(rgb)
    out = np.concatenate([np.clip(np.rint(out), 0, 255), alpha], axis=-1).astype(np.uint8)
    return Image.fromarray(out)


def hue_shift(rgb):
    """파랑 계열(색상 195~240°)만 남보라(#4A2FD0, 250°) 쪽으로 +35° 돌리고 진한 정도에 비례해 조금 어둡게. 회색·검정·흰색은 그대로."""
    r, g, b = [rgb[..., i] / 255 for i in range(3)]
    mx, mn = np.maximum(np.maximum(r, g), b), np.minimum(np.minimum(r, g), b)
    v, c = mx, mx - mn
    s = np.where(mx > 0, c / np.maximum(mx, 1e-9), 0)
    hue = np.zeros_like(mx)
    nz = c > 1e-9
    hr = nz & (mx == r); hg = nz & (mx == g) & ~hr; hb = nz & ~hr & ~hg
    hue[hr] = ((g - b)[hr] / c[hr]) % 6
    hue[hg] = (b - r)[hg] / c[hg] + 2
    hue[hb] = (r - g)[hb] / c[hb] + 4
    hue *= 60
    win = np.clip((hue - 185) / 10, 0, 1) * np.clip((250 - hue) / 10, 0, 1)
    wv = np.clip((v - 0.3) / 0.2, 0, 1)
    wt = win * wv * np.clip(s / 0.04, 0, 1)
    h2 = hue + 35 * wt
    v2 = v * (1 - 0.15 * s * wt)
    # hsv → rgb
    hh = (h2 / 60) % 6
    cc = v2 * s
    xx = cc * (1 - np.abs(hh % 2 - 1))
    m = v2 - cc
    z = np.zeros_like(hh)
    sel = [(hh < 1, cc, xx, z), ((hh >= 1) & (hh < 2), xx, cc, z), ((hh >= 2) & (hh < 3), z, cc, xx),
           ((hh >= 3) & (hh < 4), z, xx, cc), ((hh >= 4) & (hh < 5), xx, z, cc), (hh >= 5, cc, z, xx)]
    R, G, B = np.zeros_like(hh), np.zeros_like(hh), np.zeros_like(hh)
    for cond, a1, a2, a3 in sel:
        R = np.where(cond, a1, R); G = np.where(cond, a2, G); B = np.where(cond, a3, B)
    return np.stack([(R + m), (G + m), (B + m)], axis=-1) * 255


def process(rel, kind, check):
    path = os.path.join(ROOT, rel)
    if not os.path.exists(path):
        print('없음', rel); return
    im = Image.open(path)
    if rel.endswith('.ico'):
        sizes = sorted(im.info.get('sizes') or {im.size})
        big = max(sizes)
        im.size = big
        frame = recolor_frame(im.convert('RGBA'), kind)
        if frame is None: print('건너뜀(이미 바뀜)', rel); return
        if check: print('바꿈 예정', rel, sizes); return
        frame.save(path, format='ICO', sizes=sizes)
        print('바꿈', rel, sizes); return
    frame = recolor_frame(im, kind)
    if frame is None: print('건너뜀(이미 바뀜)', rel); return
    if check: print('바꿈 예정', rel, im.size); return
    assert frame.size == im.size
    frame.save(path, optimize=True)
    print('바꿈', rel, frame.size)


if __name__ == '__main__':
    check = '--check' in sys.argv
    for rel in WORKER_ICONS: process(rel, 'worker', check)
    for rel in GIG_ICONS: process(rel, 'gig', check)
    for rel in ADMIN_ICONS: process(rel, 'admin', check)
    for rel in HUE_PICTURES: process(rel, 'hue', check)
