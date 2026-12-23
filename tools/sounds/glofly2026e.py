"""Glofly log-off sounds to go with Lullaby, round 12 (Dec 23, 2026).

Lullaby (glofly2026d.py) greets you: a breathy "Glo-fly" rising from C to G over a C-major pad that
fades in. These say good-bye in the same voice, over the same pad, but fall and settle instead.
All of them are over inside 2.5 seconds, which is as long as quitting Glofly waits for the sound.

Run:  python glofly2026e.py <out-folder>     (numpy + scipy; ffmpeg on PATH)
Writes logoff-<id>.wav/.mp3/.ogg + manifest.json. "lullabye" is the app's log-off sound:
apps/desktop/src/renderer/src/assets/sounds/logoff-lullabye.ogg is that exact render.
"""

import json
import os
import subprocess
import sys
import wave

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sung2026 as v  # noqa: E402
from signature2026 import SR, finish, kalimba, lp, mix, n  # noqa: E402
import soft2026 as soft  # noqa: E402

v.STYLE['warmsoft'] = dict(shift=.93, src='tri', vib=(4.6, .01), breath=.12, chorus=0)
GOOD, BYE, NIGHT = 'g u - d', 'b a i -', 'n a i t'
GLO, FLY = 'g o u -', 'f a i -'


def voice(notes, cut=3000, harmony=None):
    return lp(v.sing(notes, 'warmsoft', harmony), cut)


def over_pad(sung, chord=('C3', 'G3', 'E4'), dur=1.5, attack=.18, tau=.5, start=.1):
    """Lullaby's pad, but already there when the voice starts, and fading out under its last note."""
    return mix([(0, soft.pad([n(c) for c in chord], dur, attack, tau, 900), .35), (start, sung, .9)])


SOUNDS = [
    ('lullabye', 'Lulla-bye', 'Lullaby turned around: the same breathy voice sings “Good-bye”, falling from G to C over the same warm chord.',
     lambda: over_pad(voice([(0, GOOD, 'G4', .2), (.25, BYE, 'C4', .58)])), .28, 1.7),
    ('goodnight', 'Good-night', 'A sleepy “Good-night” in smaller steps, E down to C. The coziest one.',
     lambda: over_pad(voice([(0, GOOD, 'E4', .22), (.28, NIGHT, 'C4', .5)], 2800)), .28, 1.7),
    ('byebye', 'Bye-bye', 'Two soft “bye”s, the second lower and longer, like a small wave from the door.',
     lambda: over_pad(voice([(0, BYE, 'G4', .24), (.31, BYE, 'E4', .54, 'D4')]), chord=('C3', 'G3', 'D4')), .28, 1.7),
    ('home', 'Glo-fly, falling', 'The login’s own word sung downward, G to C. The closest match to Lullaby.',
     lambda: over_pad(voice([(0, GLO, 'G4', .22), (.21, FLY, 'C4', .6)])), .28, 1.7),
    ('duet', 'Lulla-bye, two voices', 'Two breathy voices a third apart, with one quiet kalimba note at the end, like a light going out.',
     lambda: mix([(0, over_pad(voice([(0, GOOD, 'G4', .2), (.25, BYE, 'C4', .56)], 2800, [0, 4]))),
                  (.95, soft.soften(kalimba(n('C5')), 2400), .12)]), .28, 1.7),
]


def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    manifest = []
    for sid, name, desc, fn, wet, rt in SOUNDS:
        st = finish(fn(), wet, rt, .8)  # a little under the login: leaving is quieter than arriving
        # Never cut off by quitting: the last of the echo fades out by 2.35 s.
        end = int(2.35 * SR)
        if len(st) > end:
            st = st[:end]
            fade = int(.5 * SR)
            st[-fade:] *= (np.cos(np.linspace(0, np.pi, fade)) * .5 + .5)[:, None]
        path = os.path.join(out, f'logoff-{sid}')
        with wave.open(path + '.wav', 'wb') as f:
            f.setnchannels(2)
            f.setsampwidth(2)
            f.setframerate(SR)
            f.writeframes((np.clip(st, -1, 1) * 32767).astype('<i2').tobytes())
        for ext, codec in (('mp3', 'libmp3lame'), ('ogg', 'libopus')):
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', path + '.wav', '-c:a', codec, '-b:a', '128k', f'{path}.{ext}'], check=True)
        manifest.append(dict(id=sid, name=name, desc=desc, secs=round(len(st) / SR, 1)))
    with open(os.path.join(out, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=1, ensure_ascii=False)


if __name__ == '__main__':
    main()
