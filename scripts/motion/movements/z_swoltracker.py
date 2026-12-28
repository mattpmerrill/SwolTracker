"""SwolTracker's own movements, for the MIT source library at f28f0b3. See README.md next to this file.

Copied to motions/sets/z_swoltracker.py, so it runs after every other set: new movements go to the end of the
catalogue and no existing one changes, except the burpee. None of these has a mistake view.
"""
import numpy as np
from lib import *
import mistakes
from gear import BAND, FRAME, STEEL, DARK
from sets.a_squat import UP, G, wedge, SIDES_
from sets.d_hinge import dumb, HM, bridge, GM
from sets.e_glutes import loop
from sets.h_press import OHP, STAND, SITP, PB
from sets.j_arms import push
from sets.n_power import jump, fly

OURS = set()
def own(name): OURS.add(slug(name)); return name
def entry(id_): return next(e for e in ALL if e['id'] == id_)

# --- push press with the bar: the dumbbell push press's timing on the barbell overhead press's path
PRESS_TIMES = [(0, 0), (.05, 0), (.20, 1), (.23, 1), (.40, 2), (.60, 2), (.88, 0), (1, 0)]
ex(own('Barbell Push Press'), 'fd sd.8 tr.8 q.6 g.5', [OHP[0], {**OHP[0], 'drop': .075, 'lean': 2}, OHP[1]], 3.4, PRESS_TIMES,
   {**STAND, 'th': (-1, 0, 0), 'gw': .152}, prop='bar', arm='bar', barf='front2', rig='overhead', load=.2)

# --- high pull: both hands on one bell, wide stance, from the hinge to the chest with the elbows high.
# The hands are placed by the bar (up, forward of the shoulders) with a fixed grip width, so that they stay side by
# side on the handle on both bodies.
LOW_ = dict(drop=.17, lean=46, bar=(-.62, .06), el=(1, -.1, -.3), nod=-14, sh=(0, 0, 0))
DRIVE_ = dict(drop=.045, lean=16, bar=(-.59, .16), el=(1, 0, -.3), nod=-6, sh=(0, 0, 0))
EXT_ = dict(drop=-.014, lean=-4, fp=12, bar=(-.42, .20), el=(1, -.1, .25), nod=0, sh=(0, .025, 0))
TOP_ = dict(drop=.002, lean=-3, bar=(-.19, .22), el=(1, -.15, .45), nod=0, sh=(0, .025, 0))
FALL_ = dict(drop=.010, lean=4, bar=(-.50, .18), el=(1, .1, -.3), nod=-4, sh=(0, 0, 0))
ex(own('Kettlebell High Pull'), 'g h.8 tp.9 sd.7 ub.7 q.6 fa.4', [LOW_, DRIVE_, EXT_, TOP_, FALL_], 2.8, [0, .24, .37, .48, .70],
   {'fw': .125, 'fo': 18, 'kn': (.4, 0, 1), 'th': (-1, 0, 0), 'gw': .046}, prop='kettlebell-down', arm='bar', barf='sh', rig='grip', load=.25, flow=True, root='bal', camera=(.8, .2, 1))

# --- burpee: the source movement with a deeper crouch (the flat-backed one read as a bear crawl in the still), and
# the thumbs up where the hands are free, so the wrists no longer hang
burpee = entry('burpee')
for key in burpee['spec']['keys']:
    if not key.get('fl') and key.get('h', (0, 0, 0))[2] >= .2 and key['h'][1] < 0: key['th'] = (0, 1, .25)
for key in burpee['spec']['keys']:
    if key.get('fp') == 40: key.update(hip=(0, .40, -.22), lean=64, hw=(.19, 0, .36))      # the crouch with hands down
OURS.add('burpee')

# --- lateral walk with a band under the knees: two steps to one side, two back, the feet never crossing
def side(left, right, **moving):
    """Where each foot stands, as a half width. The hips are half way between them."""
    return {'fwL': left, 'fwR': right, 'hip': (.91 * (right - left), 0, -.02), **moving}
ex(own('Banded Lateral Walk'), 'ab g.9 q.5', [side(-.04, .20), side(.08, .20), side(.08, .08), side(.20, .08), side(.20, -.04), side(.20, .08), side(.08, .08), side(.08, .20)],
   4.8, [(j / 8, j % 8) for j in range(9)], {'drop': .105, 'lean': 28, 'fo': 6, 'kn': (.3, 0, 1), 'u': (.35, -1, .25), 'el': (.8, -.5, -.5), 'eb': 128, 'tw': 60},
   root='high', lift=.05, gear=lambda g: loop(g, 'shin', .10, .085, .04), camera=(.35, .22, 1))

# --- double-under: one higher jump, the rope goes round twice and passes under the feet both times while in the air
UNDER = 0.2       # the share of the loop, either side of the top of the jump, at which the rope is under the feet
FAST = (np.pi - 4 * np.pi * UNDER) / np.sin(2 * np.pi * UNDER)
def double_rope(g):
    n = g.n - 1; N = 12
    def turn(t):      # two turns a loop, quicker while in the air and never stopping
        t = (t + .5) % 1 - .5
        return np.pi + 4 * np.pi * t + FAST * np.sin(2 * np.pi * t)
    def pt(i, j):
        a, b = g.grip('L', i), g.grip('R', i); th = turn(i / n); s = np.sin(np.pi * j / N) ** .55; out = (b - a) / np.linalg.norm(b - a)
        m = a + (b - a) * j / N + out * -0.42 * np.sign(np.sin(2 * np.pi * j / N)) * abs(np.sin(2 * np.pi * j / N)) ** 0.4; R = .5 * (a[1] + b[1]) - .012
        # the two sides leave the hands outwards, so the rope clears the forearms on its way round
        return m + V(0, -np.cos(th) * (R if np.cos(th) > 0 else R * 1.03), -np.sin(th) * R) * s
    # thicker and lighter than the library's skipping rope, which all but disappears on the app's dark tiles
    for j in range(N): g.move(0, .017, .017, 0xE8ECF0, lambda i, j=j: pt(i, j), lambda i, j=j: pt(i, j + 1))
    for k in 'LR': g.handle(k, .075, 0xC2553F, .018)
jump(own('Double-Unders'), [(0, fly(0.19, fp=34, u=(.5, -1, .12), eb=66)), (.20, fly(0.13, fp=36, u=(.5, -1, .12), eb=66)), (.50, dict(drop=.030, lean=3, fp=7)), (.80, fly(0.13, fp=36, u=(.5, -1, .12), eb=66))],
     1.3, 'ca q.6 fa.5 co.4', dict(u=(.42, -1, .12), el=(.2, 0, -1), eb=66, tw=20, fw=.045), rig='grip', gear=double_rope, camera=(.75, .16, 1))

# --- glute bridge held at the top
bridge(own('Glute Bridge Hold'), GM, keys=[up_(27), up_(26)], sec=4.0)

# --- push-down with a band from overhead
def high_band(g):
    y, z = 2.06, .66
    g.tube([-.55, y, z], [.55, y, z], .022, FRAME)
    for s, k in SIDES_:
        g.beam([s * .55, 0, z], [s * .55, y, z], .05); g.box([s * .55, .02, z], [.07, .04, .55])
        g.stretch(V(s * .10, y, z), lambda i, k=k: g.grip(k, i), .024); g.handle(k, .048)
push(own('Banded Tricep Pushdown'), 140, high_band)

# --- split jumps: down into a lunge, up, legs change in the air
def lunge_(front, **more):
    back = 'L' if front == 'R' else 'R'
    return {'drop': .21, 'lean': 9, f'fz{front}': .28, f'fz{back}': -.34, f'fp{front}': 0, f'fp{back}': 48, f'kn{back}': (.06, -.35, 1), f'kn{front}': (.10, 0, 1), f'fy{front}': 0, f'fy{back}': 0, **more}
def drive_(front): return lunge_(front, drop=-.005, lean=3, fpL=30, fpR=44)
AIR_ = dict(drop=-.14, lean=2, fzL=0, fzR=0, fyL=.20, fyR=.20, fpL=34, fpR=34, knL=(.08, -.1, 1), knR=(.08, -.1, 1))
jump(own('Jumping Lunges'), [(0, lunge_('R')), (.11, drive_('R')), (.25, AIR_), (.39, drive_('L')), (.50, lunge_('L')), (.61, drive_('L')), (.75, AIR_), (.89, drive_('R'))],
     2.2, 'q g.9 ca.7 h.5 co.3', dict(fw=.060, fo=5, u=(.35, -1, .25), el=(.8, -.5, -.5), eb=128, tw=60), camera=(1, .18, .6))

# --- goblet squat with the heels on wedges
ex(own('Heel-Elevated Goblet Squat'), 'q g.65 ad.4 co.4', [UP, dict(drop=.265, lean=16)], 4.0, LOWER, {**G, 'fp': 12, 'fy': .008},
   prop='goblet-dumbbell', arm='ik', af='c', load=.3, gear=wedge)

# --- the Arnold press on a bench with a back rest
arnold = entry('arnold-press')
# the hands a little wider at the start and the top, where the two dumbbells met in front of the body
wider = [{**key, 'h': (key['h'][0] + .04, *key['h'][1:])} if key['h'][0] < 0 else key for key in arnold['spec']['keys']]
ALL.append({**arnold, 'id': slug(own('Seated Dumbbell Arnold Press')), 'name': 'Seated Dumbbell Arnold Press', 'gear': PB,
            'spec': {**arnold['spec'], 'keys': wider, 'base': {**arnold['spec']['base'], **SITP}, 'modes': {**arnold['spec']['modes'], 'root': 'fix'}}})

# --- the plain dumbbell Romanian deadlift (the source only has its variations). Soft knees, about 20 to 25 degrees at the
# bottom, so it does not read as a deadlift from the floor; the arms angle back to keep the dumbbells by the legs
dumb(own('Dumbbell Romanian Deadlift'), HM, 66, .022, top=dict(u=(.10, -1, .12)), low=dict(u=(.10, -1, -.26)))

_of = mistakes.of
mistakes.of = lambda e: [] if e['id'] in OURS else _of(e)
