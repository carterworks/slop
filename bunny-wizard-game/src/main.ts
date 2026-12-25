import * as THREE from 'three';
import { Land } from './world/land';
import { Forest } from './world/forest';
import { landTextures, U } from './render/shared';
import { Pipeline, QUALITY } from './render/pipeline';
import { Terrain } from './render/terrain';
import { Trees } from './render/trees';
import { leafSheet } from './render/leaves';
import { setHour } from './render/sky';

document.body.style.cssText = 'margin:0;overflow:hidden;background:#000';
const land = new Land();
const forest = new Forest(land);
landTextures(land);
const pipe = new Pipeline(document.querySelector('canvas')!);
pipe.final.uFade.value = 0;
const scene = new THREE.Scene();
const terrain = new Terrain();
const trees = new Trees(forest, leafSheet(), pipe.renderer);
scene.add(terrain.mesh, trees.group);
const cam = new THREE.PerspectiveCamera(65, 1, 0.08, 3200);
pipe.resize(innerWidth, innerHeight, QUALITY.high);
cam.aspect = innerWidth / innerHeight;
cam.updateProjectionMatrix();
const frustum = new THREE.Frustum();
const o = { x: 0, y: 112, z: 0, yaw: 0, pitch: -0.1, hour: 7.5, cloud: 0.55, mist: 1 };
Object.assign(window, { dev: { o, land, forest, pipe, U, THREE, frames(n: number) { for (let i = 0; i < n; i++) frame(1 / 60); pipe.renderer.getContext().finish(); return pipe.renderer.info.render; } } });
function frame(dt: number) {
  U.uTime.value += dt;
  setHour(o.hour, o.cloud, o.mist);
  cam.position.set(o.x, o.y < 5 ? land.heightAt(o.x, o.z) + o.y : o.y, o.z);
  cam.rotation.set(o.pitch, o.yaw, 0, 'YXZ');
  cam.updateMatrixWorld();
  frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  terrain.update(cam.position, frustum);
  trees.update(cam.position);
  pipe.render(scene, cam, cam.position, 170);
}
