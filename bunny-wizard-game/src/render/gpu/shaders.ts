/** Every shader the game has, already made into WGSL. `tools/shaders.mjs` packs them. */
export class Shaders {
  readonly used = new Set<string>();

  private constructor(private readonly made: Record<string, string>) {}

  static async load(): Promise<Shaders> {
    const at = await fetch(`${import.meta.env.BASE_URL}shaders.json`).catch(() => null);
    return new Shaders(at?.ok && at.headers.get('content-type')?.includes('json') ? await at.json() : {});
  }

  get empty() {
    return !Object.keys(this.made).length;
  }

  get(name: string, stage: 'vert' | 'frag', code: string): string | null {
    this.used.add(name);
    const made = this.made[name];
    if (made !== undefined) return made;
    if (!import.meta.env.DEV) {
      console.error(`No WGSL was packed for ${name}. Run tools/shaders.mjs.`);
      return null;
    }
    // Whatever draws first needs it now, and only a developer who has just changed a shader waits for it.
    const ask = new XMLHttpRequest();
    ask.open('POST', `/__wgsl?name=${name}&stage=${stage}`, false);
    ask.send(code);
    if (ask.status !== 200) throw new Error(ask.responseText);
    return (this.made[name] = ask.responseText);
  }
}
