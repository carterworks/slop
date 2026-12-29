import { buildScene } from './scene.js';

const { LEVELS } = buildScene(params);
return { objects: C.scene.objects.length, levels: LEVELS.map((level) => Number(level.toFixed(3))) };
