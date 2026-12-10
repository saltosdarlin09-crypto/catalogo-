"""Genera el subconjunto de Font Awesome 6.4.0 que usan las páginas públicas.

Uso (herramientas gratuitas, solo en desarrollo):
  1. Descargar de https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/ los archivos
     css/all.min.css y webfonts/fa-solid-900.ttf, fa-regular-400.ttf, fa-brands-400.ttf
     en una carpeta temporal (no dentro de public/).
  2. pip install fonttools brotli
  3. python scripts/build-icon-subset.py <carpeta_descargada>

Resultado: public/fonts/fa-store-*.woff2 y public/fontawesome-store.css.
El administrador sigue usando Font Awesome completo desde el CDN.
La prueba tests/icon-subset.test.cjs falla si una página pública usa un icono no incluido.
"""
import pathlib
import re
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
PUBLIC_SOURCES = [
    "index.html", "contacto.html", "nosotros.html", "politicas.html", "locales.html",
    "storefront-app.js", "storefront-media-fit.js",
    "product-variants.js", "product-related.js", "product-newness.js", "store-contact.js",
    "home-enhancements.js", "store-logo.js", "informational-page.js", "locales.js",
]
STYLE_WORDS = {"solid", "regular", "brands", "fw", "spin", "pulse", "lg", "xs", "sm", "xl", "2x", "3x"}
FONTS = {
    "solid": ("fa-solid-900.ttf", "fa-store-solid.woff2"),
    "regular": ("fa-regular-400.ttf", "fa-store-regular.woff2"),
    "brands": ("fa-brands-400.ttf", "fa-store-brands.woff2"),
}


def used_icons():
    text = "\n".join((PUBLIC / name).read_text(encoding="utf-8") for name in PUBLIC_SOURCES)
    # Solo nombres de clase (no rutas como fonts/fa-store-solid.woff2).
    names = set(re.findall(r"(?<![\w/.-])fa-([a-z0-9]+(?:-[a-z0-9]+)*)(?![\w.])", text))
    return sorted(n for n in names if n not in STYLE_WORDS)


def main(download_dir):
    download = pathlib.Path(download_dir)
    css = (download / "all.min.css").read_text(encoding="utf-8")
    icons = used_icons()
    # Reglas de icono de FA 6: .fa-nombre:before{content:"\f290"} (a veces con alias agrupados).
    icon_rules = {}
    for selectors, code in re.findall(r"([^{}]+)\{content:\"\\([0-9a-f]+)\"\}", css):
        for selector in selectors.split(","):
            match = re.fullmatch(r"\.fa-([a-z0-9-]+):(?:before|:before)", selector.strip())
            if match:
                icon_rules[match.group(1)] = code
    missing = [name for name in icons if name not in icon_rules]
    if missing:
        sys.exit("Iconos sin regla en Font Awesome 6.4.0: " + ", ".join(missing))
    codepoints = sorted({int(icon_rules[name], 16) for name in icons})
    out_fonts = PUBLIC / "fonts"
    out_fonts.mkdir(exist_ok=True)
    for source, target in FONTS.values():
        options = subset.Options()
        options.flavor = "woff2"
        options.layout_features = []
        options.name_IDs = []
        options.notdef_outline = True
        # Se parte de los TTF oficiales: los WOFF2 publicados no se pueden recortar con fontTools.
        font = TTFont(str(download / source))
        subsetter = subset.Subsetter(options)
        subsetter.populate(unicodes=codepoints)
        subsetter.subset(font)
        subset.save_font(font, str(out_fonts / target), options)
    base = """/* Font Awesome Free 6.4.0 (https://fontawesome.com, licencia: iconos CC BY 4.0, fuentes SIL OFL 1.1,
   código MIT). Subconjunto generado por scripts/build-icon-subset.py: solo los iconos de las páginas públicas. */
.fa,.fa-solid,.fa-regular,.fa-brands{-moz-osx-font-smoothing:grayscale;-webkit-font-smoothing:antialiased;display:var(--fa-display,inline-block);font-style:normal;font-variant:normal;line-height:1;text-rendering:auto}
.fa-solid,.fa{font-family:"Font Awesome 6 Free";font-weight:900}
.fa-regular{font-family:"Font Awesome 6 Free";font-weight:400}
.fa-brands{font-family:"Font Awesome 6 Brands";font-weight:400}
.fa-fw{text-align:center;width:1.25em}
.fa-lg{font-size:1.25em;line-height:.05em;vertical-align:-.075em}
.fa-xs{font-size:.75em;line-height:.08333em;vertical-align:.125em}
.fa-sm{font-size:.875em;line-height:.07143em;vertical-align:.05357em}
.fa-xl{font-size:1.5em;line-height:.04167em;vertical-align:-.125em}
.fa-2x{font-size:2em}.fa-3x{font-size:3em}
.fa-spin{animation:fa-spin 2s linear infinite}
@keyframes fa-spin{0%{transform:rotate(0deg)}to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.fa-spin{animation:none}}
@font-face{font-family:"Font Awesome 6 Free";font-style:normal;font-weight:900;font-display:block;src:url(fonts/fa-store-solid.woff2) format("woff2")}
@font-face{font-family:"Font Awesome 6 Free";font-style:normal;font-weight:400;font-display:block;src:url(fonts/fa-store-regular.woff2) format("woff2")}
@font-face{font-family:"Font Awesome 6 Brands";font-style:normal;font-weight:400;font-display:block;src:url(fonts/fa-store-brands.woff2) format("woff2")}
"""
    rules = "".join(f'.fa-{name}:before{{content:"\\{icon_rules[name]}"}}' for name in icons)
    (PUBLIC / "fontawesome-store.css").write_text(base + rules + "\n", encoding="utf-8")
    print(f"{len(icons)} iconos: {' '.join(icons)}")
    for _, target in FONTS.values():
        print(target, (out_fonts / target).stat().st_size, "bytes")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
