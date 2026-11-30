# Cut the game's sound samples out of free (CC0) recordings into public/sounds/.
#
#   python3 scripts/sounds.py <sources folder>
#
# The sources folder holds the downloads, each in its own subfolder:
#   casino/  Kenney, "Casino Audio" (kenney.nl; opengameart.org/content/54-casino-sound-effects-
#            cards-dice-chips): the Audio/ folder's .ogg files. Checkers, dice shake, felt dice.
#   bsb/     BigSoundBank (Joseph Sardin), "Two dice on wooden table" (bigsoundbank.com/s0581) and
#            "Four dice on wooden table" (s0582): UPLOAD/ogg/0581.ogg and 0582.ogg.
#   fs/      Freesound previews (the -hq.mp3 on each page): andresix, "Dice_Rolls_15cm"
#            (freesound.org/s/347807, plastic die on paper on a wooden table) as 347807.mp3;
#            L.i.Z.e.L.l.E_+, "Dice Roll" (freesound.org/s/707735) as 707735.mp3.
#   wood/    Wuzzy, "Wooden dice on wooden table roll" (opengameart.org/content/wooden-dice-on-
#            wodden-table-roll): the four .flac files as w1..w4.flac.
#
# The dice recordings are whole throws; the game needs single impacts so each one can play at the
# moment the physics has a die hit something (src/sound.js). The hits used here were picked with
# a script as clean single hits: nothing loud just before, and nothing over 40% as loud for 70 ms
# after. Each cut is trimmed to start right at its attack, faded out, normalised, and saved as
# mono MP3. Each dice sound set is in public/sounds/dice/<set>/ (die-hard, die-soft, dice-clack);
# the player picks one in the game (src/sound.js DICE_SETS). Needs ffmpeg.
# Tried and rejected: the dice in "2 dice roll (29 throws)" on OpenGameArt.
import array
import os
import subprocess
import sys

RATE = 44100
SRC = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'sounds')

KENNEY_DICE = {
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

# Dice sound sets: name -> { kind: [(file, start ms, length ms), ...], 'fx': ffmpeg filter or None }.
DICE = {
    'felt': {**KENNEY_DICE, 'fx': None},
    # The same felt recordings made firmer: less of the cloth's low thud, more of the crack.
    'firm': {
        **KENNEY_DICE,
        'fx': 'highpass=f=140,equalizer=f=320:t=o:w=1.5:g=-7,highshelf=f=3200:g=9',
    },
    'wood': {
        'die-hard': [
            ('bsb/0581.ogg', 7383, 135),
            ('bsb/0582.ogg', 18191, 73),
            ('bsb/0581.ogg', 15287, 109),
            ('bsb/0582.ogg', 21271, 86),
            ('bsb/0581.ogg', 26587, 122),
            ('bsb/0581.ogg', 26714, 102),
            ('bsb/0581.ogg', 4136, 76),
        ],
        'die-soft': [
            ('bsb/0581.ogg', 24339, 104),
            ('bsb/0582.ogg', 12915, 135),
            ('bsb/0581.ogg', 14204, 135),
            ('bsb/0581.ogg', 24448, 109),
            ('bsb/0581.ogg', 9293, 135),
            ('bsb/0581.ogg', 22167, 135),
            ('bsb/0581.ogg', 11920, 135),
        ],
        'dice-clack': [('bsb/0581.ogg', 7383, 135), ('bsb/0582.ogg', 18191, 73)],
        'fx': None,
    },
    'board': {
        'die-hard': [
            ('fs/347807.mp3', 7648, 135),
            ('fs/347807.mp3', 16534, 135),
            ('fs/347807.mp3', 18916, 135),
            ('fs/347807.mp3', 5387, 135),
            ('fs/347807.mp3', 3389, 135),
            ('fs/347807.mp3', 13996, 113),
        ],
        'die-soft': [
            ('fs/347807.mp3', 11655, 84),
            ('fs/347807.mp3', 22960, 135),
            ('fs/347807.mp3', 3226, 87),
            ('fs/347807.mp3', 11957, 135),
            ('fs/347807.mp3', 21040, 135),
            ('fs/347807.mp3', 5647, 135),
            ('fs/347807.mp3', 880, 135),
        ],
        'dice-clack': [('fs/347807.mp3', 5387, 135), ('fs/347807.mp3', 16534, 135)],
        'fx': None,
    },
    'wooden-dice': {
        'die-hard': [
            ('wood/w3.flac', 415, 114),
            ('wood/w2.flac', 81, 81),
            ('wood/w3.flac', 534, 79),
            ('wood/w3.flac', 618, 81),
        ],
        'die-soft': [('wood/w4.flac', 101, 130), ('wood/w3.flac', 1267, 95)],
        'dice-clack': [('wood/w2.flac', 81, 81), ('wood/w3.flac', 618, 81)],
        'fx': None,
    },
    'tabletop': {
        'die-hard': [
            ('fs/707735.mp3', 886, 92),
            ('fs/707735.mp3', 3954, 122),
            ('fs/707735.mp3', 983, 135),
            ('fs/707735.mp3', 1163, 135),
        ],
        'die-soft': [('fs/707735.mp3', 12310, 79), ('fs/707735.mp3', 18914, 135)],
        'dice-clack': [('fs/707735.mp3', 1163, 135), ('fs/707735.mp3', 886, 92)],
        'fx': None,
    },
}

# Everything else (checkers and the dice shake), from Kenney's pack, in public/sounds/.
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


def load(path, fx=None):
    """Mono 16-bit samples of an audio file, through the ffmpeg filter `fx` if given."""
    raw = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path, *(['-af', fx] if fx else []), '-ac', '1', '-ar', str(RATE), '-f', 's16le', '-'],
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


def write(folder, cuts, fx=None):
    """Cut and save each sample in `cuts` ({ name: [(file, start, length)] }) into `folder`."""
    os.makedirs(folder, exist_ok=True)
    for name, parts in cuts.items():
        for k, (src, start, length) in enumerate(parts, 1):
            out = os.path.join(folder, f'{name}-{k}.mp3')
            save(cut(load(os.path.join(SRC, src), fx), start, length), out)
            print(out)


write(OUT, OTHER)
for name, kinds in DICE.items():
    write(os.path.join(OUT, 'dice', name), {k: v for k, v in kinds.items() if k != 'fx'}, kinds['fx'])
