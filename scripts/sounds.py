# Cut the game's sound samples out of Kenney's "Casino Audio" pack (CC0, kenney.nl; mirrored at
# opengameart.org/content/54-casino-sound-effects-cards-dice-chips) into public/sounds/.
#
#   python3 scripts/sounds.py <sources folder>
#
# The sources folder has the pack's Audio/ folder's .ogg files in a subfolder called casino/.
#
# The dice recordings are whole throws; the game needs single impacts so each one can play at the
# moment the physics has a die hit something (src/sound.js), so this cuts them out one by one.
# Each cut is trimmed to start right at its attack, faded out, normalised, and saved as mono MP3.
# Needs ffmpeg.
import array
import os
import subprocess
import sys

RATE = 44100
SRC = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'sounds')

DICE = {
    'die-hard': [
        ('casino/die-throw-2.ogg', 70, 150),
        ('casino/die-throw-2.ogg', 345, 150),
        ('casino/die-throw-3.ogg', 68, 150),
        ('casino/die-throw-4.ogg', 115, 150),
        ('casino/die-throw-1.ogg', 150, 150),
    ],
    'die-soft': [
        ('casino/die-throw-2.ogg', 212, 110),
        ('casino/die-throw-3.ogg', 222, 80),
        ('casino/die-throw-3.ogg', 304, 90),
        ('casino/die-throw-3.ogg', 394, 110),
    ],
    'dice-clack': [('casino/dice-throw-1.ogg', 26, 140), ('casino/dice-throw-3.ogg', 48, 120)],
}

# The checkers and the dice shake.
OTHER = {
    'chip-lay': [(f'casino/chip-lay-{k}.ogg', 0, n) for k, n in ((1, 170), (2, 227), (3, 240))],
    'chip-stack': [(f'casino/chips-stack-{k}.ogg', 0, n) for k, n in ((1, 285), (5, 184), (6, 208))],
    'chip-collide': [(f'casino/chips-collide-{k}.ogg', 0, n) for k, n in ((1, 256), (2, 227))],
    'dice-shake': [
        ('casino/dice-shake-1.ogg', 290, 500),
        ('casino/dice-shake-2.ogg', 250, 500),
        ('casino/dice-shake-3.ogg', 200, 500),
    ],
}


def load(path):
    """Mono 16-bit samples of an audio file."""
    raw = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(RATE), '-f', 's16le', '-'],
        capture_output=True,
        check=True,
    ).stdout
    a = array.array('h')
    a.frombytes(raw)
    return a


def cut(samples, start_ms, length_ms):
    """The slice, starting 1 ms before its attack, faded out over its last third, normalised."""
    a = samples[int(start_ms * RATE / 1000) : int((start_ms + length_ms) * RATE / 1000)]
    peak = max(abs(x) for x in a) or 1
    attack = next(i for i, x in enumerate(a) if abs(x) > 0.3 * peak)
    a = a[max(0, attack - RATE // 1000) :]
    n = len(a)
    fade = n // 3
    gain = 0.89 * 32767 / peak  # -1 dBFS
    return array.array('h', (int(x * gain * min(1, (n - i) / fade)) for i, x in enumerate(a)))


def save(samples, path):
    """Write mono MP3."""
    subprocess.run(
        ['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', '-',
         '-codec:a', 'libmp3lame', '-b:a', '96k', path],
        input=samples.tobytes(),
        check=True,
    )


def write(folder, cuts):
    """Cut and save each sample in `cuts` ({ name: [(file, start, length)] }) into `folder`."""
    os.makedirs(folder, exist_ok=True)
    for name, parts in cuts.items():
        for k, (src, start, length) in enumerate(parts, 1):
            out = os.path.join(folder, f'{name}-{k}.mp3')
            save(cut(load(os.path.join(SRC, src)), start, length), out)
            print(out)


write(OUT, {**DICE, **OTHER})
