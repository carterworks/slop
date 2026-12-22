import type { Biome } from '../../core/types';
import { alpine } from './alpineBiome';
import { desert } from './desert';
import { forest } from './forest';

export const biomes = { forest, desert, alpine } satisfies Record<Biome['id'], Biome>;

export { alpine, desert, forest };
