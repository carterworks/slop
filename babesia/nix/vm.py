import shlex

machine.wait_for_unit("multi-user.target")
machine.succeed(
    "zpool create -O compression=zstd tank /dev/vdb",
    "zfs create tank/data",
    "chown alice /tank/data",
    "su alice -c 'head -c 40000000 /dev/urandom > /tank/data/big; echo one > /tank/data/note'",
    "install -d -o alice -m 700 /home/alice/.ssh /shots",
    "su alice -c 'ssh-keygen -q -t ed25519 -N \"\" -f ~/.ssh/id_ed25519; cp ~/.ssh/id_ed25519.pub ~/.ssh/authorized_keys'",
)


def names(what="snapshot"):
    return machine.succeed(f"zfs list -H -o name -t {what} -r tank").split()


def drive(target, *steps):
    line = " ".join(map(shlex.quote, [target, *steps]))
    print(machine.succeed(f"su - alice -c {shlex.quote('babesia ' + line)} 2>&1"))


def press(*steps, target="/tank/data"):
    drive(target, "--pools", "--render", "changes", "click=1010,76", "click=400,500", *steps)


HELPER, COPY = "click=1370,181", "click=1250,185"
TAKE, RUN, SNAPSHOTS = "click=1384,362", "click=1300,138", "click=1253,154"

try:
    # A plain user may not touch the pool, so this ends at the password box, which has the keyboard.
    press(TAKE, RUN, "shot=/shots/1-password.ppm")
    assert names() == [], names()

    press(TAKE, RUN, "text=wrong", "key=enter", "shot=/shots/2-wrong.ppm")
    assert names() == [], names()

    press(TAKE, RUN, "text=candy cane", "key=enter", SNAPSHOTS, "click=1097,287", "shot=/shots/3-taken.ppm")
    assert len(names()) == 1, names()

    machine.succeed(f"zfs destroy {names()[0]}")

    # From here on the button in each sheet sits lower the more the sheet has to say.
    SUDO = ("text=candy cane", "key=enter")
    FIRST, COMPARE, HOLD, ROLL_BACK, DESTROY = "click=1097,287", "click=1254,793", "click=1368,793", "click=1339,829", "click=1254,867"
    RUN_SHORT, RUN_LOSES, RUN_DESTROY = "click=1300,124", "click=1300,150", "click=1300,176"
    machine.succeed("zfs snapshot tank/data@one", "echo two > /tank/data/note; touch /tank/data/new")

    press(SNAPSHOTS, FIRST, COMPARE, *SUDO, "shot=/shots/4-compare.ppm")

    press(SNAPSHOTS, FIRST, HOLD, "shot=/shots/5-hold.ppm", RUN_SHORT, *SUDO)
    assert "babesia" in machine.succeed("zfs holds -H tank/data@one")

    press(SNAPSHOTS, FIRST, "shot=/shots/6-held.ppm", DESTROY, RUN_DESTROY, *SUDO)
    assert names() == ["tank/data@one"], "a protected snapshot was destroyed"

    press(SNAPSHOTS, FIRST, HOLD, RUN_SHORT, *SUDO)
    assert "babesia" not in machine.succeed("zfs holds -H tank/data@one")

    press(SNAPSHOTS, FIRST, ROLL_BACK, "shot=/shots/8-rollback.ppm", RUN_LOSES, *SUDO)
    assert machine.succeed("cat /tank/data/note") == "one\n"
    machine.fail("test -e /tank/data/new")

    press(SNAPSHOTS, FIRST, DESTROY, "shot=/shots/9-destroy.ppm", RUN_DESTROY, *SUDO)
    assert names() == [], names()

    press("click=1368,154", "click=1211,221", "shot=/shots/10-setting.ppm", RUN_SHORT, *SUDO)
    assert machine.succeed("zfs get -H -o value compression tank/data") == "lz4\n"

    # The same over SSH, where the sheet also names the host.
    machine.succeed("su - alice -c 'ssh -o BatchMode=yes localhost true'")
    press(TAKE, "shot=/shots/11-remote.ppm", "click=1300,164", *SUDO, target="alice@localhost:/tank/data")
    assert len(names()) == 1, names()

    # A snapshot is only mounted when something enters it, also through SSH.
    machine.succeed("zfs snapshot tank/data@past", "rm /tank/data/big")
    for host in ("", "alice@localhost:"):
        seen = machine.succeed(f"su - alice -c 'babesia {host}/tank/data/.zfs/snapshot/past --time'")
        assert seen.startswith("2 files") and "40.0 MB" in seen.replace("40 MB", "40.0 MB"), seen
        machine.succeed("umount /tank/data/.zfs/snapshot/past")

    # Files: an older version comes back beside the current one, and the Trash takes two clicks.
    machine.succeed(
        "zfs create tank/files; mkdir -p /tank/files/shop/node_modules/lib; echo {} > /tank/files/shop/package.json",
        "head -c 30000000 /dev/urandom > /tank/files/shop/node_modules/lib/x; chown -R alice /tank/files",
        "zfs snapshot tank/files@old; echo changed >> /tank/files/shop/node_modules/lib/y; sync",
    )
    ITEM, TRASH, VERSIONS = "click=1200,866", "click=1152,854", "click=1255,854"
    drive("/tank/files", "--render", "changes", ITEM, VERSIONS, "shot=/shots/12-versions.ppm", "click=1370,819", "shot=/shots/13-restored.ppm")
    print(machine.succeed("ls -la /tank/files/shop"))
    machine.succeed("test $(ls -d /tank/files/shop/node_modules?* | wc -l) = 1")
    machine.succeed("rm -r /tank/files/shop/node_modules?*")
    drive("/tank/files", "--render", "changes", ITEM, TRASH, "shot=/shots/14-armed.ppm")
    machine.succeed("test -d /tank/files/shop/node_modules")
    drive("/tank/files", "--render", "changes", ITEM, TRASH, TRASH, "shot=/shots/15-trashed.ppm")
    machine.succeed("test ! -e /tank/files/shop/node_modules", "test -d /tank/files/.Trash-*/files/node_modules")

    # The history reads snapshots of the real pool, and brings back a folder that is gone.
    machine.succeed(
        "zfs create tank/log; mkdir /tank/log/lost; head -c 50000000 /dev/urandom > /tank/log/lost/a; head -c 9000000 /dev/urandom > /tank/log/kept",
        "chown -R alice /tank/log; zfs snapshot tank/log@one; zfs snapshot tank/log@same; rm -r /tank/log/lost; zfs snapshot tank/log@two; sync",
    )
    HISTORY, OLDER, RESTORE = "click=716,76", "key=left", "click=1335,868"
    for i, host in enumerate(("", "alice@localhost:")):
        drive(f"{host}/tank/log", "--render", "changes", HISTORY, OLDER, OLDER, f"shot=/shots/{16 + i}-history.ppm", "click=300,300", RESTORE)
        machine.succeed("cmp /tank/log/lost.from-same/a /tank/log/.zfs/snapshot/one/lost/a", "rm -r /tank/log/lost.from-same")

    near, far = (
        machine.succeed(f"su - alice -c 'babesia {t} --time'").splitlines()[1] for t in ("/tank", "alice@localhost:/tank")
    )
    assert near == far, (near, far)

    # The helper reads the same. Where the home folder runs no programs, it goes to /var/tmp.
    def helped(way="helper"):
        out = machine.succeed(f"su - alice -c 'babesia alice@localhost:/tank --with={way} --time' 2>&1").splitlines()
        assert near in out, (near, out)

    PROBES = "ls /home/alice/.cache/babesia/probe-* /var/tmp/babesia-*/probe-* 2>/dev/null || true"
    helped("find")
    assert machine.succeed(PROBES) == "", "a scan with find copied something"
    helped()
    assert machine.succeed(PROBES).startswith("/home/alice/.cache/babesia/probe-"), machine.succeed(PROBES)
    helped("auto")
    machine.succeed("rm -r /home/alice/.cache/babesia; mount -t tmpfs -o noexec,mode=1777 none /home/alice/.cache")
    helped()
    assert machine.succeed(PROBES).startswith("/var/tmp/babesia-"), machine.succeed(PROBES)
    machine.succeed("rm -r /var/tmp/babesia-*; mount -t tmpfs -o noexec,mode=1777 none /var/tmp")
    helped()
    assert machine.succeed(PROBES) == "", "a copy that cannot run was left behind"
    machine.succeed("umount /var/tmp /home/alice/.cache")

    # In the window it asks before the first copy, and remembers the answer.
    drive("alice@localhost:/tank", "--render", "changes", HELPER, "shot=/shots/20-helper.ppm")
    assert machine.succeed(PROBES) == "", "the copy came before the answer"
    drive("alice@localhost:/tank", "--render", "changes", HELPER, COPY, "shot=/shots/21-helped.ppm")
    assert machine.succeed(PROBES) != ""
    assert "yes" in machine.succeed("cat /home/alice/.local/state/babesia/machines")
finally:
    machine.copy_from_machine("/shots")
