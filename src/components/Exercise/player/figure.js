// The look of the figure: materials, lights, framing and scene. The still pictures
// (scripts/build-motion.mjs) and the live viewer both use this, so they match.
// Scene construction adapted from cihataykas/talktofit-3d-exercises@f28f0b3,
// web/src/player/index.ts (MIT).
import * as THREE from 'three';
import { paintMuscles, paintSpot } from './paint.js';
import { Skin } from './skin.js';

export const FOV = 6;
const EMBER = 0xff5a1f;
/** Marks the place a mistake shows. */
const WARN = 0xe3ab3f;
const GRAPHITE = 0xa3a3a8;
/** A muscle with at least this share is primary: full ember. The others get a weaker tint. */
const PRIMARY_SHARE = 0.8;

export const muscleStrength = (share) => (share >= PRIMARY_SHARE ? 0.8 : 0.34);

/** Loads everything one clip needs. */
export async function loadParts(library, id, sex, signal) {
  const clip = await library.clip(id, sex, signal);
  const { rig, prop, stationary, pieces = [], rigid = [] } = clip.header;
  const [bones, moving, fixed, ...machine] = await Promise.all([
    library.rig(rig),
    prop ? library.equipment(prop) : null,
    stationary ? library.equipment(stationary) : null,
    ...[...pieces.map(([name]) => name), ...rigid].map((name) => library.equipment(name)),
  ]);
  return { clip, bones, moving, fixed, machine };
}

/** Dark steel, keeping the lighter and darker parts of the source equipment apart. */
function steel(color, lift = 0) {
  const hsl = {};
  new THREE.Color(color).getHSL(hsl);
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color().setHSL(0.6, 0.04, 0.15 + 0.24 * hsl.l + lift),
    roughness: 0.42,
    metalness: 0.15,
    side: THREE.DoubleSide,
  });
}

function equipment(asset) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(asset.floats('positions'), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(asset.floats('normals'), 3));
  geometry.setIndex(new THREE.BufferAttribute(asset.array('indices', Uint16Array), 1));
  let start = 0;
  const materials = asset.header.colors.map((color, i) => {
    geometry.addGroup(start, asset.header.counts[i], i);
    start += asset.header.counts[i];
    return steel(color);
  });
  return new THREE.Mesh(geometry, materials);
}

/** Benches, bands and machines are made of cylinders, boxes and balls. */
function primitive([shape, width, depth, color]) {
  const geometry =
    shape === 0
      ? new THREE.CylinderGeometry(0.5, 0.5, 1, 24)
      : shape === 1
        ? new THREE.BoxGeometry()
        : new THREE.SphereGeometry(0.5, 24, 16);
  // Ropes, cables and straps are so thin that in dark steel they vanish into the background.
  const mesh = new THREE.Mesh(geometry, steel(color, Math.min(width, depth) < 0.035 ? 0.22 : 0));
  mesh.scale.set(width, 1, depth);
  return mesh;
}

const up = new THREE.Vector3(0, 1, 0);
const head = new THREE.Vector3();
const tail = new THREE.Vector3();

function stretch(mesh, ends, at) {
  tail.set(ends[at], ends[at + 1], ends[at + 2]);
  head.set(ends[at + 3], ends[at + 4], ends[at + 5]);
  const length = tail.distanceTo(head);
  mesh.visible = length > 0.0001;
  if (!mesh.visible) return;
  mesh.position.lerpVectors(tail, head, 0.5);
  mesh.scale.y = length;
  mesh.quaternion.setFromUnitVectors(up, head.sub(tail).divideScalar(length));
}

function place(mesh, at, i) {
  mesh.position.set(at[i], at[i + 1], at[i + 2]);
  mesh.quaternion.set(at[i + 3], at[i + 4], at[i + 5], at[i + 6]).normalize();
}

/** Soft dark spots under whatever touches the floor. */
function floor(spots) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  for (const [x, z, radius, opacity] of spots) {
    const [cx, cy, r] = [(x + 1.25) * 204.8, (z + 1.25) * 204.8, radius * 204.8 * 1.25];
    const fade = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    fade.addColorStop(0, `rgba(0, 0, 0, ${Math.min(0.85, opacity * 2)})`);
    fade.addColorStop(0.55, `rgba(0, 0, 0, ${Math.min(0.5, opacity)})`);
    fade.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 512, 512);
  }
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2.5, 2.5),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function skinMaterial(paint) {
  const material = new THREE.MeshStandardMaterial({ color: GRAPHITE, roughness: 0.52, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.paint_tint = paint.tint;
    shader.uniforms.paint_most = paint.most;
    shader.uniforms.paint_gain = paint.gain;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float paint;\nvarying float vPaint;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaint = paint;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vPaint;\nuniform vec3 paint_tint;\nuniform float paint_most, paint_gain;',
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float mark = smoothstep(0.0, 1.0, clamp(vPaint * paint_gain, 0.0, 1.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, paint_tint, paint_most * mark);`,
      );
  };
  return material;
}

/** Warm key, two cool rims. The group turns with the camera so every side is lit alike. */
export function createLights() {
  const group = new THREE.Group();
  group.add(new THREE.HemisphereLight(0xffffff, 0x2a2d33, 1.0));
  const add = (color, strength, ...at) => {
    const light = new THREE.DirectionalLight(color, strength);
    light.position.set(...at);
    group.add(light, light.target);
  };
  add(0xfff6ee, 2.7, -2.5, 5, 3.5);
  add(0xe6edff, 4.2, 3, 3, -4);
  add(0xe6edff, 3.4, -4, 2, -3);
  return group;
}

/** The body and equipment of one exercise. `strengths` is one number per muscle of the clip. */
export function createFigure({ clip, bones, moving, fixed, machine }, strengths) {
  const skin = new Skin(clip, bones);
  const group = new THREE.Group();
  const body = new THREE.BufferGeometry();
  const count = skin.weld.length;
  for (const [name, size] of [['position', 3], ['normal', 3], ['paint', 1]]) {
    body.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * size), size));
  }
  body.setIndex(new THREE.BufferAttribute(skin.indices, 1));
  const paint = { tint: { value: new THREE.Color(EMBER) }, most: { value: 0.93 }, gain: { value: 1 } };
  const mesh = new THREE.Mesh(body, skinMaterial(paint));
  mesh.frustumCulled = false;
  group.add(mesh);

  if (fixed) group.add(equipment(fixed));
  const props = [];
  if (moving) {
    const first = equipment(moving);
    const joints = skin.propJoints.length ? skin.propJoints : [null];
    joints.forEach((joint, i) => props.push([joint, i ? first.clone() : first]));
    group.add(...props.map(([, object]) => object));
  }
  const parts = [];
  for (const part of clip.header.parts ?? []) {
    const shape = primitive(part);
    group.add(shape);
    if (part.length === 4) parts.push(shape);
    else stretch(shape, part, 4);
  }
  const { pieces = [] } = clip.header;
  const rigid = [];
  machine.forEach((asset, i) => {
    const object = equipment(asset);
    if (i < pieces.length) place(object, pieces[i].slice(1), 0);
    else rigid.push(object);
    group.add(object);
  });
  let shadow = null;
  if (clip.header.shadows) group.add((shadow = floor(clip.header.shadows)));

  let muscle = 0;

  function pose(frame, weights) {
    skin.pose(frame, weights);
    const position = body.getAttribute('position');
    const normal = body.getAttribute('normal');
    for (let i = 0; i < count; i++) {
      const k = 3 * skin.weld[i];
      for (let c = 0; c < 3; c++) {
        position.array[3 * i + c] = skin.points[k + c];
        normal.array[3 * i + c] = skin.normals[k + c];
      }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
    for (const [joint, object] of props) {
      if (joint === null) object.position.copy(skin.bar);
      else skin.hold(joint, object.position, object.quaternion);
    }
    parts.forEach((part, i) => stretch(part, skin.ends, 6 * i));
    rigid.forEach((part, i) => place(part, skin.places, 7 * i));
  }

  /** `spot` marks the region of a mistake; without it the worked muscles are lit. */
  function repaint({ selected = muscle, spot = null } = {}) {
    muscle = selected;
    const radius = spot && clip.header.guides?.[spot.id]?.radius;
    const marked = radius ? paintSpot(skin, spot.region, radius) : null;
    const weights = marked ?? paintMuscles(skin, strengths, muscle);
    paint.tint.value.set(marked ? WARN : EMBER);
    paint.gain.value = marked ? 1.8 : 1;
    const attribute = body.getAttribute('paint');
    skin.weld.forEach((id, i) => attribute.setX(i, weights[id]));
    attribute.needsUpdate = true;
  }

  /** Everything that must stay in view, as world points, for the frame that is posed now. */
  function points(out) {
    group.updateMatrixWorld(true);
    const vertex = new THREE.Vector3();
    group.traverse((object) => {
      if (!object.isMesh || object === shadow || !object.visible) return;
      const position = object.geometry.getAttribute('position');
      for (let i = 0; i < position.count; i += 3) {
        out.push(vertex.fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld).clone());
      }
    });
    return out;
  }

  /** Area of one muscle group (1-based) facing a direction: how much of it a camera there sees. */
  function facing(group, from) {
    const { points: p, triangles } = skin;
    const counts = clip.header.counts;
    const start = counts.slice(0, group).reduce((sum, n) => sum + n, 0);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    let seen = 0;
    for (let i = start; i < start + counts[group]; i += 3) {
      a.fromArray(p, 3 * triangles[i]);
      b.fromArray(p, 3 * triangles[i + 1]).sub(a);
      c.fromArray(p, 3 * triangles[i + 2]).sub(a);
      seen += Math.max(0, b.cross(c).dot(from));
    }
    return seen;
  }

  function dispose() {
    group.traverse((object) => {
      if (!object.isMesh) return;
      object.geometry.dispose();
      for (const material of [object.material].flat()) {
        material.map?.dispose();
        material.dispose();
      }
    });
  }

  return { skin, group, pose, repaint, points, facing, dispose };
}

/**
 * The pose people know the exercise by (bottom of a squat, top of a press): the frame where the body
 * is furthest from where it started. Clips begin and end at rest.
 */
export function peakFrame(skin) {
  skin.pose(0);
  const start = Float32Array.from(skin.points);
  let best = 0;
  let most = 0;
  for (let frame = 3; frame < skin.frames; frame += 3) {
    skin.pose(frame);
    let moved = 0;
    for (let i = 0; i < start.length; i += 3) {
      moved += Math.hypot(skin.points[i] - start[i], skin.points[i + 1] - start[i + 1], skin.points[i + 2] - start[i + 2]);
    }
    if (moved > most) [best, most] = [frame, moved];
  }
  return best;
}

/** Camera directions to try when the default one hides a muscle; three-quarter views first. */
const AZIMUTHS = [35, -35, 55, -55, 125, -125, 145, -145, 90, -90];

/** `azimuth` if the muscle groups show well from it, otherwise the angle that shows them best. */
export function azimuthFor(figure, groups, azimuth, elevation) {
  const seen = (az) => groups.reduce((sum, group) => sum + figure.facing(group, direction(az, elevation)), 0);
  const mine = seen(azimuth);
  let best = azimuth;
  let top = mine;
  for (const az of AZIMUTHS) {
    const value = seen(az) * (Math.abs(az) === 90 ? 0.9 : 1);
    if (value > top) [best, top] = [az, value];
  }
  return mine >= 0.7 * top ? azimuth : best;
}

export function direction(azimuth, elevation) {
  const a = THREE.MathUtils.degToRad(azimuth);
  const e = THREE.MathUtils.degToRad(elevation);
  return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}

/** Height and width of the square the camera shows for a standing figure, in metres. */
const SCALE = 2.15;
const MARGIN = 1.07;

/**
 * Where the camera looks and how much it shows, for a square picture. Standing figures share one
 * scale and one floor line; low ones (lying, kneeling) are centred and drawn a little larger.
 */
export function frameView(figure, view, frames, forms = [undefined]) {
  const from = direction(...view);
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), from).normalize();
  const above = new THREE.Vector3().crossVectors(from, right);
  const points = [];
  // A mistake can reach further than the good form (ours, ADR-010): a lean back, an arm too high.
  for (const frame of frames) {
    for (const weights of forms) {
      figure.pose(frame, weights);
      figure.points(points);
    }
  }
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const point of points) {
    [point.dot(right), point.dot(above), point.dot(from)].forEach((v, i) => {
      low[i] = Math.min(low[i], v);
      high[i] = Math.max(high[i], v);
    });
  }
  const width = (high[0] - low[0]) * MARGIN;
  const height = (high[1] - low[1]) * MARGIN;
  const standing = height > 1.45;
  const size = Math.max(width, height, standing ? SCALE : 1.9);
  // A standing figure sits on a floor line near the bottom; a low one is centred.
  const middle = standing ? low[1] - 0.035 * size + size / 2 : (low[1] + high[1]) / 2;
  const target = new THREE.Vector3()
    .addScaledVector(right, (low[0] + high[0]) / 2)
    .addScaledVector(above, middle)
    .addScaledVector(from, (low[2] + high[2]) / 2);
  return { target, from, size };
}

/** Puts the camera (and the lights with it) on a framed view. */
export function aim(camera, lights, { target, from, size }) {
  const distance = size / Math.min(1, camera.aspect) / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
  camera.position.copy(target).addScaledVector(from, distance);
  camera.lookAt(target);
  lights.rotation.y = Math.atan2(from.x, from.z);
}

/** Frames sampled across the clip, so that the whole movement stays in view. */
export function sampleFrames(figure, count = 6) {
  const { frames } = figure.skin;
  return Array.from({ length: count }, (_, i) => Math.floor((i * frames) / count));
}
