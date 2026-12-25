import type { SpellId } from '../game/spells';
import type { PlaceId } from '../world/places';

export const FOUND: Record<PlaceId, string> = {
  stump: 'What a tree that must have been. There is something shining on top of it.',
  lanterns: 'Three stone lanterns, and not one of them lit. The wicks are too high for me.',
  barrow: 'A small door, and a great many thorns who feel strongly about it.',
  bog: 'There is an island out there with a shrine on it. The water looks deep. I do not swim.',
  gorge: 'The bridge has gone. The pillar has not. Something is waiting on it.',
  hollow: 'I cannot see my own paws. There is something in here that wants to be seen first.',
  ice: 'A bell, frozen right through, with a light asleep inside.',
  font: 'A great stone bowl, bone dry, looking up. I think it is waiting for rain.',
};

export const BREW_NOTES: Record<SpellId, string> = {
  lantern: 'Good company in the dark.',
  roots: 'I should aim it.',
  cap: 'If I leap off the top, I could open the glider.',
  part: 'Manners matter.',
  fog: 'I had no idea there was so much valley in there.',
  kindle: 'Not indoors.',
  hearth: 'Then I need not come home every night.',
  rain: 'I will want my hat.',
  stones: 'They stand up if you ask in the right voice.',
  lightfoot: 'Do not sneeze.',
};

export const WEATHER = (w: { mist: number; cloud: number; drizzle: boolean }) =>
  w.drizzle ? 'Soft rain on the slates.' : w.mist > 1.15 ? 'Thick mist, right up to the door.' : w.cloud < 0.5 && w.mist < 0.8 ? 'Clear. You can see for miles.' : w.cloud > 0.7 ? 'Low cloud on the mountains.' : 'A little mist, and birds.';
