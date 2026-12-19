"""Glofly login "Glo-fly", round 10 (Dec 19, 2026).

Chip asked for five more startup sounds that say "Glofly". Same homemade synthetic voice as
Duskwing (sung2026.py: no speech engine, no person), same smooth low register he picked (around
C4-G4), soft and rounded. New ideas instead of small variations: a two-voice duet, a firefly that
answers, a falling "settle in", a hum before the word, and a lullaby with a pad under it.

Run:  python glofly2026d.py <out-folder>   (numpy + scipy; ffmpeg on PATH)
Writes login-<id>.wav/.mp3 + manifest.json. Duskwing (round 9's "deep-long") is included as the
reference. Every sound is rendered in page order, so files match the preview exactly.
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

GLO, FLY = 'g o u -', 'f a i -'
v.STYLE['warm'] = dict(shift=.93, src='saw', vib=(4.6, .01), breath=.06, chorus=0)
v.STYLE['warmsoft'] = dict(shift=.93, src='tri', vib=(4.6, .01), breath=.12, chorus=0)

S = []


def sound(sid, name, desc, fn, wet=.22, rt=1.5):
    S.append(dict(id=sid, name=name, desc=desc, fn=fn, wet=wet, rt=rt))


def glofly(lo, hi, style='deep', d1=.2, d2=.56, gap=.21, harmony=None):
    return v.sing([(0, GLO, lo, d1), (gap, FLY, hi, d2)], style, harmony)


def build():
    sound('ref-duskwing', 'Reference: Duskwing (today\'s default)', 'Round 9\'s deep, held "Glo-fly" (C to G).',
          lambda: glofly('C4', 'G4', 'deep'))
    # 1. two soft voices a third apart
    sound('duet', 'Firefly duet', 'Two soft voices singing "Glo-fly" together, a third apart (C to G, E to B).',
          lambda: lp(glofly('C4', 'G4', 'warm', harmony=[0, 4]), 3400), wet=.26, rt=1.7)
    # 2. the voice, then a little kalimba answers with the same two notes
    sound('answer', 'Firefly answers', '"Glo-fly", then a soft kalimba echoes the two notes back, like a firefly blinking.',
          lambda: mix([(0, glofly('C4', 'G4', 'deep', .2, .46)),
                       (.82, soft.soften(kalimba(n('C5')), 2600), .22),
                       (1.02, soft.soften(kalimba(n('G5')), 2600), .2)]), wet=.26, rt=1.8)
    # 3. falling: arriving home, settling in
    sound('settle', 'Settle in', '"Glo-fly" stepping down instead of up (G to C): calm, like coming home.',
          lambda: glofly('G4', 'C4', 'warm', .2, .6))
    # 4. a short hum, then the word
    sound('hum-hello', 'Mm, Glo-fly', 'A short closed-mouth hum, then "Glo-fly" (C, E to G): friendly, like a smile.',
          lambda: mix([(0, soft.hum(n('C4'), .26), .55),
                       (.3, glofly('E4', 'G4', 'warm', .18, .52))]))
    # 5. lullaby: breathy voice over a warm pad
    sound('lullaby', 'Lullaby', 'Breathy, soft "Glo-fly" over a warm C-major pad that fades in (C to G).',
          lambda: mix([(0, soft.pad([n('C3'), n('G3'), n('E4')], 1.6, .35, .7, 900), .35),
                       (.12, lp(glofly('C4', 'G4', 'warmsoft', .22, .6), 3000), .9)]), wet=.28, rt=1.9)


def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    build()
    manifest = []
    for s in S:
        st = finish(s['fn'](), s['wet'], s['rt'], 1.0)
        path = os.path.join(out, f"login-{s['id']}")
        pcm = (np.clip(st, -1, 1) * 32767).astype('<i2')
        with wave.open(path + '.wav', 'wb') as f:
            f.setnchannels(2)
            f.setsampwidth(2)
            f.setframerate(SR)
            f.writeframes(pcm.tobytes())
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', path + '.wav', '-c:a', 'libmp3lame', '-b:a', '128k', path + '.mp3'], check=True)
        manifest.append({'id': s['id'], 'name': s['name'], 'desc': s['desc'], 'secs': round(len(st) / SR, 1)})
        print(s['id'], round(len(st) / SR, 1))
    with open(os.path.join(out, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=1)


if __name__ == '__main__':
    main()
