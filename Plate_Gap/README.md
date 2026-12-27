# Plate Gap

Mark what you eat, see which nutrients look low. English and Chinese versions on one page.

- English: `Plate_Gap/?lang=en`
- 中文: `Plate_Gap/?lang=zh`

The two versions have their own foods, nutrient targets and wording, so they are separate inside `src/en` and `src/zh`. `src/page.html` holds both and the switch.

To change something, edit a file in `src/`, then run `python3 build.py`. It rewrites `index.html`.
