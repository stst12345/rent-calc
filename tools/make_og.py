#!/usr/bin/env python3
"""og-image.png (1200×630) 생성 — 실행: python3 tools/make_og.py"""
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
BG = "#f5f2ec"
INK = "#151b26"
BRAND = "#12315b"
GOLD = "#f0c46a"
ACCENT = "#a9741f"
GRAY = "#4a5567"
LINE = "#e4e2db"
CARD = "#ffffff"
FONT = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"


def f(size):
    return ImageFont.truetype(FONT, size)


img = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(img)

# 배경 장식
d.ellipse((850, -300, 1560, 410), fill="#efeade")
d.ellipse((-300, 470, 260, 1030), fill="#e9eef6")

# 브랜드
d.rounded_rectangle((80, 54, 124, 98), radius=12, fill=BRAND)
d.line((88, 82, 102, 70, 116, 82), fill=GOLD, width=4, joint="curve")
d.line((92, 82, 92, 93, 112, 93, 112, 82), fill=GOLD, width=4, joint="curve")
d.text((138, 76), "전세·월세 계산기", font=f(29), fill=INK, anchor="lm")

# 아이브로우 칩
label = "2026.12 기준금리 3.25% 반영"
lw = d.textlength(label, font=f(22))
d.rounded_rectangle((80, 130, 80 + lw + 40, 176), radius=23, fill="#fbf0dc")
d.text((100, 153), label, font=f(22), fill=ACCENT, anchor="lm")

# 헤드라인
d.text((80, 232), "전세를 월세로,", font=f(68), fill=INK, anchor="lm")
d.text((80, 310), "이 조건 합법일까?", font=f(68), fill=BRAND, anchor="lm")
d.rectangle((84, 348, 620, 356), fill="#f2d79f")

# 서브 카피
d.text((80, 400), "법정 전환율 상한 · 갱신 5% · 중개보수 · 전세보증 한도", font=f(26), fill=GRAY, anchor="lm")
d.text((80, 442), "보증금만 넣으면 3초 안에 판정합니다", font=f(26), fill=GRAY, anchor="lm")

# 오른쪽 카드: 상한 계산
cx0, cy0, cx1, cy1 = 720, 190, 1120, 470
d.rounded_rectangle((cx0, cy0, cx1, cy1), radius=26, fill=CARD, outline=LINE, width=2)
d.rectangle((cx0, cy0, cx0 + 7, cy1), fill=BRAND)
d.text((cx0 + 34, cy0 + 40), "법정 전환율 상한", font=f(22), fill=ACCENT, anchor="lm")
d.text((cx0 + 34, cy0 + 82), "연 10% 와", font=f(24), fill=GRAY, anchor="lm")
d.text((cx0 + 34, cy0 + 118), "기준금리 + 2%p 중", font=f(24), fill=GRAY, anchor="lm")
d.text((cx0 + 34, cy0 + 154), "낮은 비율", font=f(24), fill=GRAY, anchor="lm")
d.line((cx0 + 34, cy0 + 186, cx1 - 34, cy0 + 186), fill=LINE, width=2)
d.text((cx0 + 34, cy0 + 238), "5.25%", font=f(76), fill=BRAND, anchor="lm")

# 하단 근거
d.text((80, 545), "주택임대차보호법 제7조의2 · 시행령 제9조 · 공인중개사법 시행규칙 별표 1 · HUG 상품안내", font=f(19), fill="#8790a0", anchor="lm")
d.text((80, 580), "rent.1yeol.com", font=f(21), fill=BRAND, anchor="lm")

img.save("og-image.png", optimize=True)
print("saved og-image.png", img.size)
