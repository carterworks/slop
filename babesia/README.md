# Babesia

Shows what fills a disk as fields of blue dots, on this machine or over SSH, and manages the ZFS
pools under it. The same dots draw every view: they fly from one to the next, and the pointer pushes
them aside a little.

Babesia is a parasite of penguins, and this is a Linux port of [Leech](https://github.com/cyriltovena/leech)
by Cyril Tovena. It is written in [Blood](https://blood-lang.org).

![Going into a folder, up into 3D and back through the snapshots](docs/demo.webp)

![Files](docs/files.webp)
![The 3D view](docs/solid.webp)
![Pools](docs/pools.webp)

## Run it

```sh
nix run . -- ~/code              # a folder; without one, the whole machine
nix run . -- nas:/mnt/tank       # another machine, by its SSH name
nix run . -- nas: --pools        # its pools
```

It needs Wayland or X11 and a Vulkan driver. From a terminal outside the desktop session, name the
display: `WAYLAND_DISPLAY=wayland-1`. `--time` and `--zfs` print to the terminal instead.

## Files

- Click a field to go in, Escape to go out.
- **Amber** marks what can be built or downloaded again: `node_modules`, Rust
  targets, caches, shader caches. Filter it by kind, size and age, and move it to the Trash.
- The denser the dots, the newer the files. Fields without a name are too small for one, and *smaller
  files* are too small to draw on their own.
- Sizes are blocks on disk, so compression counts. The size before it stands next to it.
- *Versions* on a picked folder lists its older states in ZFS snapshots. *Restore* puts a copy
  beside the current one and never overwrites.

## History

![History](docs/history.webp)

*History* above the map takes the folder on it back through the snapshots of its ZFS dataset. Drag
the dates below the map, use the left and right keys, or press *Play*, and the fields grow, shrink
and vanish.

- The bars show how large the folder was. The panel lists what changed between that date and now.
- Go into folders as usual, also into those that are gone by now. *Restore a copy* brings one back
  beside the original, and *Look inside* opens the snapshot itself.
- Every snapshot is one more scan. They run in the background, both ends first, and the date you
  look at jumps the queue. A snapshot that nothing was written before is not read again.
- With more than 64 snapshots, it shows 64 spread evenly over all of them.
- Child datasets have snapshots of their own and stay out.

## Pools

- The map comes from ZFS's own accounting, so it is there at once, whatever the size.
- **Amber** marks space that only snapshots hold. *Snapshots* lists them with a timeline, looks
  inside one, compares one with the present, and rolls back.
- Select snapshots to see what destroying them together frees. ZFS works that out in a dry run; the
  sizes in the list cannot be added up, since snapshots share blocks.
- *Protect* puts a hold on a snapshot, so nothing can destroy it.
- Take snapshots, create datasets, change compression, record size, access times, read-only and
  quota, scrub and trim.

Babesia shows the exact command before it changes a pool. It first runs that command as you, then
with `sudo`, and asks for the password if `sudo` wants one. The password stays in memory until you
close the window. To do without root, delegate the rights:

```sh
sudo zfs allow -u $USER snapshot,destroy,mount,hold,release,rollback,diff tank
```

It does not destroy datasets, and it does not roll back the dataset that is mounted at `/`.

## 3D

*3D* lifts the map into up to three plates, each the inside of one field on the plate below. A
string of beads leads to the largest file, or to the dataset you selected.

- Drag to turn the plates, click a field to go in.
- Beside the files, the panel lists the five largest. Click one to lead the beads there, and again
  to see its details.

## Other machines

Babesia needs a login without a password prompt (a key or an agent) and GNU `find`, which TrueNAS
has. Moving to the Trash and the worktree checks work on this machine only.

*Read with* chooses how the disk is read:

- **find** installs nothing there.
- **Helper** copies `babesia-probe` there, our own scanner in one static file of less than 1 MB, to
  `~/.cache/babesia` or, if that may not hold programs, `/var/tmp`. It only lists folders. Delete the
  file to remove it.
- **Automatic** lets both read different folders of the same scan in turn, gives the rest to the
  faster one and remembers it for that machine. Choose it again to compare again.

Babesia asks once per machine before the first copy, after a scan that took longer than three
seconds. If the helper cannot run there, `find` takes over. The package holds the helper for its own
kind of processor only. In a terminal, `--with=find`, `helper` or `auto` chooses for one run.

## How it stays fast

- Local scans read directories with `getdents` and ask `statx` for only the fields they use, on all
  cores, with work stealing. 12.7 million files took 82 s from a cold cache on a 12-core machine.
- On ZFS the size of a folder is its number of entries, so the read that only says "no more" is
  left out.
- A folder with thousands of files is cut up, so all threads work on it.
- `--time` runs in a small program of its own that does not load the window's libraries.
- A scan enters child datasets and other disks, but no network or virtual filesystems. Bind mounts
  and hard links count once. Snapshots stay out.
- Remote scans run several `find`s at once over one SSH connection, or the helper, which sends a
  hundred thousand files in about 160 KB.
- One thread per CPU reads, up to twelve. Once they mostly wait, for a disk or a server, 48 more join.
- Snapshots are listed per dataset. Listing a whole pool can take seconds.

Median time to sum up a folder on ZFS with a warm cache, on a busy 6-core i7-8700K, with the tools
taking turns:

| | Linux source, 97 thousand entries | `~/Projects`, 1.3 million files |
| --- | --- | --- |
| **`babesia --time`** | **56 ms** | **0.96 s** |
| `bdu -s` 0.1.3, from the Blood repo | 59 ms | 1.45 s |
| `dua` 3.2.0 | 64 ms | 1.26 s |
| `dust -d 1` 1.2.8 | 100 ms | 2.29 s |
| `du -s` | 332 ms | 7.70 s |

The same Linux source on other filesystems, in a virtual machine with 4 CPUs. *Cold* means nothing
cached and a disk that takes 1 ms per request; for NFS, a round trip takes 2 ms.

| | Babesia | `bdu` | `dua` | `dust` | `du` |
| --- | --- | --- | --- | --- | --- |
| ext4, cold | **0.26 s** | 1.67 s | 1.67 s | 1.68 s | 6.53 s |
| XFS, cold | **0.32 s** | 1.39 s | 1.40 s | 1.39 s | 5.41 s |
| Btrfs, cold | **0.40 s** | 1.58 s | 1.57 s | 1.55 s | 6.00 s |
| F2FS, cold | **0.82 s** | 1.70 s | 1.70 s | 1.72 s | 6.55 s |
| NFS, cold | **0.98 s** | 10.2 s | 13.3 s | 13.0 s | – |
| ext4, warm | 68 ms | 70 ms | 72 ms | 108 ms | 224 ms |
| XFS, warm | 62 ms | 61 ms | 62 ms | 101 ms | 206 ms |
| Btrfs, warm | 69 ms | 70 ms | 72 ms | 104 ms | 231 ms |
| F2FS, warm | 64 ms | 64 ms | 67 ms | 103 ms | 215 ms |

One folder with 100 thousand files on NFS is the exception: `bdu` needs 1.1 s for it, Babesia 1.3 s.

Over SSH, the same folder with both ways to read another machine:

| | `find` | Helper |
| --- | --- | --- |
| No delay | 1.5 s | 0.18 s |
| 20 ms round trip | 1.8 s | 0.29 s |
| 20 ms round trip, 20 Mbit/s | 3.2 s | 0.30 s |

On a slow line, `Compression yes` for that host in `~/.ssh/config` makes `find` about a quarter
faster. On a fast one it costs more than it saves, so Babesia does not ask for it.

Unlike `du`, Babesia does not count the blocks that folders themselves take.

Files that share blocks through `cp --reflink` or deduplication count each time.

## License

MIT, like Leech. The font in `share/` is [Chakra Petch](https://github.com/cadsondemak/Chakra-Petch) under the
SIL Open Font License.
