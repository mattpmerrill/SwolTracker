// The live figure: plays one exercise in a canvas with the materials, lights and camera of the still
// pictures (figure.js). Playback and form blending adapted from
// cihataykas/talktofit-3d-exercises@f28f0b3, web/src/player/index.ts (MIT).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as F from './figure';

const ease = (t) => t * t * (3 - 2 * t);
const SWAY = THREE.MathUtils.degToRad(14);

/** Throws when the device cannot make a WebGL context. */
export function createViewer(canvas, { reducedMotion = false, onFrame, onLost } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(F.FOV, 1, 0.1, 200);
  const lights = F.createLights();
  scene.add(lights);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableZoom = false;

  let figure = null;
  let home = null;
  let angle = [0, 0];
  let view = null;
  let move = null;
  let change = null;
  let weights = { good: 1 };
  let mistake = null;
  let clock = 0;
  let speed = 1;
  let playing = false;
  let touched = false;
  let swayTime = 0;
  let raf = 0;
  let last = 0;
  let disposed = false;

  const frame = () => Math.floor(clock);
  const spot = () => (mistake ? { id: mistake.id, region: mistake.region } : null);

  function look(next) {
    view = next;
    controls.target.copy(next.target);
    F.aim(camera, lights, next);
  }

  function draw() {
    figure.pose(frame(), weights);
    onFrame?.(clock / figure.skin.frames);
  }

  function wake() {
    if (!raf && !disposed && !document.hidden) raf = requestAnimationFrame(tick);
  }

  function tick(time) {
    raf = 0;
    // A tab in the background must not jump ahead when it comes back.
    const dt = Math.min(1 / 12, last ? (time - last) / 1000 : 0);
    last = time;
    let stale = false;
    if (figure) {
      if (change) {
        change.time += dt;
        const t = Math.min(1, change.time / 0.6);
        weights = Object.fromEntries(Object.entries(change.from).map(([k, w]) => [k, w * (1 - ease(t))]));
        weights[change.to] = (weights[change.to] ?? 0) + ease(t);
        if (t === 1) {
          weights = { [change.to]: 1 };
          change = null;
        }
        stale = true;
      }
      if (move) {
        move.time += dt;
        const t = ease(Math.min(1, move.time / 0.44));
        look({
          target: move.from.target.clone().lerp(move.to.target, t),
          from: move.from.from.clone().lerp(move.to.from, t).normalize(),
          size: move.from.size + (move.to.size - move.from.size) * t,
        });
        if (t === 1) move = null;
      }
      if (playing) {
        const before = frame();
        const rush = figure.skin.rushes ? (weights.tempo ?? 0) : 0;
        const { fps } = figure.skin.clip.header;
        clock = (clock + dt * fps * speed * (1 + rush)) % figure.skin.frames;
        stale ||= before !== frame();
        // A slow sway gives depth without turning the worked muscles out of sight.
        if (!reducedMotion && !touched && !mistake && !move) {
          swayTime += dt;
          const turned = home.from.clone().applyAxisAngle(camera.up, Math.sin(swayTime / 3) * SWAY);
          look({ ...home, from: turned });
        }
      }
      if (stale) draw();
    }
    lights.rotation.y = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
    renderer.render(scene, camera);
    if (playing || change || move) wake();
    else last = 0;
  }

  function go(next) {
    if (reducedMotion) {
      move = null;
      look(next);
      return;
    }
    const from = camera.position.clone().sub(controls.target).normalize();
    move = { from: { target: controls.target.clone(), from, size: view.size }, to: next, time: 0 };
  }

  function resize() {
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth || !clientHeight) return;
    renderer.setSize(clientWidth, clientHeight, false);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    if (view) F.aim(camera, lights, { ...view, from: camera.position.clone().sub(controls.target).normalize() });
    wake();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const visibility = () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
    } else wake();
  };
  document.addEventListener('visibilitychange', visibility);
  const lost = (event) => {
    event.preventDefault();
    onLost?.();
  };
  canvas.addEventListener('webglcontextlost', lost);
  controls.addEventListener('start', () => {
    move = null;
    touched = true;
  });
  controls.addEventListener('change', wake);

  return {
    async load({ library, id, sex, muscles, direction, signal }) {
      const parts = await F.loadParts(library, id, sex, signal);
      if (disposed || signal?.aborted) return false;
      figure = F.createFigure(parts, muscles.map(([, share]) => F.muscleStrength(share)));
      const peak = F.peakFrame(figure.skin);
      angle = direction;
      home = F.frameView(figure, angle, [...F.sampleFrames(figure), peak]);
      scene.add(figure.group);
      // With reduced motion it waits on the recognisable pose, the one the still picture shows.
      clock = reducedMotion ? peak : 0;
      draw();
      figure.repaint();
      resize();
      look(home);
      renderer.render(scene, camera);
      wake();
      return true;
    },
    setPlaying(value) {
      playing = value;
      wake();
    },
    setSpeed(value) {
      speed = value;
    },
    /** 0 to 1 through the clip. */
    seek(fraction) {
      if (!figure) return;
      clock = Math.min(figure.skin.frames - 1, Math.max(0, fraction * figure.skin.frames));
      draw();
      wake();
    },
    select(muscle) {
      if (!figure) return;
      figure.repaint({ selected: muscle, spot: spot() });
      if (muscle) {
        // Turn to where the chosen muscle can be seen, and stay there.
        const azimuth = F.azimuthFor(figure, [muscle], angle[0], angle[1]);
        touched = true;
        go(azimuth === angle[0] ? home : { ...home, from: F.direction(azimuth, angle[1]) });
      }
      wake();
    },
    compare(next) {
      if (!figure) return;
      mistake = next;
      const to = next ? next.id : 'good';
      if (reducedMotion) {
        change = null;
        weights = { [to]: 1 };
        draw();
      } else if (weights[to] !== 1) {
        change = { from: { ...weights }, to, time: 0 };
      }
      // The angle that shows the mistake, framed so that both forms stay whole in view.
      const guide = next && figure.skin.clip.header.guides?.[next.id];
      if (next) {
        let from = angle;
        if (guide) {
          const [x, y, z] = guide.from;
          from = [THREE.MathUtils.radToDeg(Math.atan2(x, z)), THREE.MathUtils.radToDeg(Math.atan2(y, Math.hypot(x, z)))];
        }
        const framed = F.frameView(figure, from, F.sampleFrames(figure, 12), [{ good: 1 }, { [next.id]: 1 }]);
        figure.pose(frame(), weights);
        go(framed);
      } else go(home);
      figure.repaint({ spot: spot() });
      wake();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      canvas.removeEventListener('webglcontextlost', lost);
      controls.dispose();
      figure?.dispose();
      figure = null;
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
