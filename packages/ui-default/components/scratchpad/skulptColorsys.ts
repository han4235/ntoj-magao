export const SKULPT_COLORSYS_MODULE_PATH = 'src/lib/colorsys.py';

export const SKULPT_COLORSYS_MODULE_SOURCE = String.raw`"""Color space conversion functions for the Skulpt turtle runner."""

ONE_THIRD = 1.0 / 3.0
ONE_SIXTH = 1.0 / 6.0
TWO_THIRD = 2.0 / 3.0
__all__ = ["rgb_to_yiq", "yiq_to_rgb", "rgb_to_hls", "hls_to_rgb", "rgb_to_hsv", "hsv_to_rgb"]


def _clamp(value):
    return max(0.0, min(1.0, value))


def rgb_to_yiq(r, g, b):
    y = 0.30 * r + 0.59 * g + 0.11 * b
    i = 0.74 * (r - y) - 0.27 * (b - y)
    q = 0.48 * (r - y) + 0.41 * (b - y)
    return y, i, q


def yiq_to_rgb(y, i, q):
    r = y + 0.9468822170900693 * i + 0.6235565819861433 * q
    g = y - 0.27478764629897834 * i - 0.6356910791873801 * q
    b = y - 1.1085450346420322 * i + 1.7090069284064666 * q
    return _clamp(r), _clamp(g), _clamp(b)


def rgb_to_hls(r, g, b):
    maxc = max(r, g, b)
    minc = min(r, g, b)
    lightness = (minc + maxc) / 2.0
    if minc == maxc:
        return 0.0, lightness, 0.0

    if lightness <= 0.5:
        saturation = (maxc - minc) / (maxc + minc)
    else:
        saturation = (maxc - minc) / (2.0 - maxc - minc)

    rc = (maxc - r) / (maxc - minc)
    gc = (maxc - g) / (maxc - minc)
    bc = (maxc - b) / (maxc - minc)
    if r == maxc:
        hue = bc - gc
    elif g == maxc:
        hue = 2.0 + rc - bc
    else:
        hue = 4.0 + gc - rc
    hue = (hue / 6.0) % 1.0
    return hue, lightness, saturation


def _hue_to_rgb(m1, m2, hue):
    hue = hue % 1.0
    if hue < ONE_SIXTH:
        return m1 + (m2 - m1) * hue * 6.0
    if hue < 0.5:
        return m2
    if hue < TWO_THIRD:
        return m1 + (m2 - m1) * (TWO_THIRD - hue) * 6.0
    return m1


def hls_to_rgb(hue, lightness, saturation):
    if saturation == 0.0:
        return lightness, lightness, lightness
    if lightness <= 0.5:
        m2 = lightness * (1.0 + saturation)
    else:
        m2 = lightness + saturation - lightness * saturation
    m1 = 2.0 * lightness - m2
    return (
        _hue_to_rgb(m1, m2, hue + ONE_THIRD),
        _hue_to_rgb(m1, m2, hue),
        _hue_to_rgb(m1, m2, hue - ONE_THIRD),
    )


def rgb_to_hsv(r, g, b):
    maxc = max(r, g, b)
    minc = min(r, g, b)
    value = maxc
    if minc == maxc:
        return 0.0, 0.0, value

    saturation = (maxc - minc) / maxc
    rc = (maxc - r) / (maxc - minc)
    gc = (maxc - g) / (maxc - minc)
    bc = (maxc - b) / (maxc - minc)
    if r == maxc:
        hue = bc - gc
    elif g == maxc:
        hue = 2.0 + rc - bc
    else:
        hue = 4.0 + gc - rc
    hue = (hue / 6.0) % 1.0
    return hue, saturation, value


def hsv_to_rgb(hue, saturation, value):
    if saturation == 0.0:
        return value, value, value

    scaled_hue = hue * 6.0
    sector = int(scaled_hue)
    fraction = scaled_hue - sector
    p = value * (1.0 - saturation)
    q = value * (1.0 - saturation * fraction)
    t = value * (1.0 - saturation * (1.0 - fraction))
    sector = sector % 6
    if sector == 0:
        return value, t, p
    if sector == 1:
        return q, value, p
    if sector == 2:
        return p, value, t
    if sector == 3:
        return p, q, value
    if sector == 4:
        return t, p, value
    return value, p, q
`;
