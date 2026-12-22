# Death Stranding Director's Cut: tiers

Nothing is served for this game. These notes are what was learned, for whoever tries again.

## Saves tier: not served

What can be read reliably is what the game's load screen lists: each save's title, time, objective and place, and its thumbnail. A game plugin that showed that was built and checked against the game (branch `game/death-stranding`, not merged), and left out, because a list of saves helps nobody while they play.

What a player would want (the orders in hand, the cargo, materials, where they are and what they have built) is in the encrypted body of each save. The body can be decrypted and unpacked, and the engine's type layouts can be read from the executable. But the save does not use those types: each of its blocks is written by a routine of its own that copies raw structures. Reading it means working out each system by hand from the game's machine code, with decoders that break when the game is patched, and then reading the game's encrypted archives for names and a map. The rest of this file records the layout as far as it was taken.

The game writes nothing else while it runs: no logs, and only saves and settings in the profile.

## Live tier: not built

The game has no mod loader. The usual way in is a DLL named after a system library the game loads, such as `version.dll`, and GBSP never places such a file itself (ADR 0010): its name cannot say whose it is. The accepted route is a generic loader someone else ships, installed by the player as a need, with GBSP's adapter as a plugin for it in a `gbsp`-named folder. That removes the naming problem and none of the work: the adapter would still be a compiled mod that reads this game's state out of memory, system by system, as described below for the save.

## What is known of its saves

Worked out from the owner's saves in November 2026 (Steam build 13300582). It is the layout, not the game's data.

### Where they are

`<profile>/AppData/Local/KojimaProductions/DeathStrandingDC/<account>/`, where `<account>` is the player's Steam account number: never serve or log it. Beside the slots, `profile/` holds the settings (`game_settings.cfg`, `bindings.cfg`, plain text) and `profile.dat`, which is encrypted the same way as a save's state.

Each slot is a folder, `autosave<n>`, `quicksave<n>` or `manualsave<n>`, holding one `checkpoint.dat`. The game keeps a ring of folders of each kind; one it has not used yet, or has cleared, is empty.

### checkpoint.dat

| Bytes | What |
|---|---|
| 24 | Three 8-byte fields, each a decimal length followed by a NUL. The game leaves whatever was in its buffer after the NUL. |
| first length | The `[Slot]` block: CRLF lines of `Key<spaces>= value`, values percent-encoded. |
| second length | A PNG thumbnail of the moment of the save. |
| third length | The game's state, encrypted. |

The three lengths and the header add up to the file's size; a file where they do not is one the game is writing.

The `[Slot]` keys, which look like the save-data fields a console shows in its own save manager. The text is in the game's language, so serve it as written and parse only the play time from it.

- `Title`: the order in progress or last completed, then ` - H:MM:SS`, the play time.
- `SubTitle`: the game's name, ` - `, then the kind of save. A quick save is called a checkpoint here.
- `Detail`: three lines, any of them empty: the main objective, the next step and the place. Lines can hold the game's inline mark-up, such as `<icon name=...>`, to drop.
- `UserParam`: `#` and eight hex digits, the same in every save seen; its meaning is unknown.
- `ModificationTime`: microseconds since 1 January of year 1, UTC.

### The encrypted state

1. The state starts with a 4-byte magic and a 4-byte key seed. The rest is XORed with a repeating 16-byte key: MurmurHash3 x64-128 of the seed followed by 12 fixed bytes from the game's executable. The method and the bytes were public only in a save resigner, mi5hmash's [DeathStrandingSaveDataResigner](https://github.com/mi5hmash/DeathStrandingSaveDataResigner) (MIT), not in any save editor; the bytes are not copied here (ADR 0003). Since the decrypted state begins with the player's account id, a game plugin can also recover the key from that known plaintext without them.
2. Decrypted, it holds a u32 length and the player's account id, which is personal: never serve it. Then comes an Oodle Kraken stream, which `games/cyberpunk-2077/kraken` decodes. The game pads it with all-zero blocks up to a fixed 12 MiB: pass that size.
3. The decoded state is not the engine's resource format, which frames each object with a type hash and a size.

A first attempt stopped for want of type layouts. A second, in November 2026, found that they can be had and that they do not help.

### The executable's type information

The engine's type descriptors are static data in `ds.exe`, which no DRM wraps, so a reader can derive every type's layout from the player's own executable, with no game running, in about a second. They matched a community table, made by running the game, for all but a handful of types. To find them, follow a pointer to a class's name string in `.data` back 0x40 bytes, with the image base from the PE header. Offsets from each descriptor's start:

- Every descriptor starts with u32 `0xFFFFFFFF`, then a kind byte at +4: 0 primitive, 1 pointer, 2 container, 3 and 5 enum, 4 class.
- A class has a u8 base count at +6, a u8 member count at +7 (category rows included), a u16 version at +0xE, a u32 size at +0x14, a u16 alignment at +0x18, a u16 flags at +0x1A, a name pointer at +0x40, a base array at +0x60 and a member array at +0x68.
- A base entry is 16 bytes: a type pointer, then a u32 offset.
- A member entry is 0x38 bytes: a type pointer at +0, a u16 offset at +8, a u16 flags at +0xA, a name pointer at +0x10, then a getter and a setter. A row with a null type is a category header, whose name applies to the rows after it.
- An enum has a u16 size at +6, a u16 value count at +8, a name at +0x10 and a value array at +0x18; each value is 0x28 bytes, the value at +0 and a name pointer at +8.
- A primitive has a u16 size at +6 and a name at +0x10. A pointer or container has its item type at +8, and at +0x10 a pointer to the wrapper's name.

### The save body

- It is byte-aligned. Integers are mostly compact: one signed byte; or `0x81` then an i16; or `0x80` then an i32.
- A header of about 0x200 bytes comes first. Its last 8 bytes are two u32: the first, plus the header's size, is the end of the blocks; the second points just before a block directory, a compact count and then (key, offset, 0) for each block. The keys appear as constants in the writers' disassembly, not as name hashes. After the directory come a string table, holding other players' names and account ids (never serve them), a sorted table of 8-byte values and a table of wide strings.
- Each block is one system's state, written by its own routine: a version (some are dates), then compact integers and raw copies of its structures. Resource ids are 16 raw bytes. Only a few small objects go through the engine's own serializer, and those carry their own schema with type and member names.
- Matching the largest field offset each writer touches against class sizes from the executable names the large blocks, as a belief, not a proof. One block of records the size of the cargo manager's is the cargo manager: one decoded record held a rotation and a world position as doubles. Another, of records the size of the construction manager's, is the construction manager. Another is believed to be the player's, since its writer refers to the player's inventory. No block's writer fits the mission system's size.
- Three doubles that look like the player's position, followed by a trail of earlier positions, were found in the newer saves. This was not checked against the game.

### Why this stops here

The cargo and the materials are in blocks whose layouts appear nowhere but in the machine code that writes them, and which block holds the orders is not known. Each block has its own version, which a patch can change. Showing them would take:

- reversing each of those writers by hand (missions, cargo, the player's inventory, the constructions), with a decoder pinned to the block versions it knows that refuses any other;
- reading the game's encrypted packfiles (magic `P@0!`), tens of gigabytes, with the executable's types, to turn the resource ids in those records into names and text in the player's language;
- a map image, from the same archives, for anything with a position.

That is more than can be checked and kept right here, and every patch could break it.

## Copy protection

From PCGamingWiki and the Steam forums, November 2026: no Denuvo and no anti-cheat. The Director's Cut (Steam app 1850570) uses Steam's own DRM and needs Steam running. The original release dropped Denuvo in December 2020, and the Director's Cut shipped without it. Check again before trusting this after a big update.
