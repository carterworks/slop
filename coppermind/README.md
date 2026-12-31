# Coppermind

A drive for files kept on your own machine, for you and your agents. An agent runs
`coppermind add report.pdf` and gets back a link; you open it, on a laptop or a phone, and see the
file, where it came from, and everything else that is kept there.

It is written in [Blood](https://blood-lang.org): one program that is the server, the command and
every page.

![Files as tiles](docs/files.webp)

Files without a picture are plates of copper. They turn green as they age.

![A file and what is known about it](docs/file.webp)
![On a phone](docs/phone.webp)

## Run it

```sh
nix run . -- serve                      # keeps files in ~/Coppermind, on http://127.0.0.1:4810
nix run . -- sign-in                    # prints a link that signs one browser in
```

There is no password. Whoever can write to the storage folder can make a sign-in link, which works
once and for 10 minutes.

| Option of `serve` | Variable | Default |
| --- | --- | --- |
| `--dir` | `COPPERMIND_DIR` | `~/Coppermind` |
| `--listen` | `COPPERMIND_LISTEN` | `127.0.0.1:4810` |
| `--url`, the address used in links | `COPPERMIND_PUBLIC_URL` | the address of the request |

## For agents and scripts

Make a token under *Tokens*, then on the machine that will use it:

```sh
coppermind connect https://coppermind.example.ts.net    # asks for the token
coppermind add report.pdf -d "Third quarter" -t report  # prints a link
make 2>&1 | coppermind add - --name build.log
coppermind search quarter '#report'
coppermind get https://coppermind.example.ts.net/f/abc234
```

`COPPERMIND_URL` and `COPPERMIND_TOKEN` work in place of `connect`. The command needs `curl` 8.3 or
newer, which the Nix package brings. [`skill/coppermind`](skill/coppermind/SKILL.md) explains all this
to an agent.

A token can add, list, search and fetch files. Changing and deleting them, and making tokens, is
only for signed-in browsers.

| Request | |
| --- | --- |
| `POST /api/files?name=…&description=…&tag=…&tag=…` | Adds the body as a file. The header `X-Coppermind-Machine` says where it came from |
| `GET /api/files?q=…&group=…&trash=1&limit=…&after=…` | Newest first. `group` is `images`, `media`, `documents` or `other` |
| `GET /api/files/ID` | One file |
| `GET /api/files/ID/content` | Its bytes. Ranges work; `?download=1` makes a browser save it |
| `GET /api/files/ID/thumbnail` | A JPEG, for images, videos and PDFs |
| `GET /api/status` | How much is kept |

All of them want `Authorization: Bearer cm_…`. Errors are `{"error": "…"}`.

## Where files are

```
~/Coppermind/
  Files/            your files, under their own names
  Trash/ID/NAME     deleted ones, until you delete them for good
  .coppermind/      a JSON record for each file, hashes of tokens, thumbnails
```

Nothing is locked in: without Coppermind, `Files/` is a folder of files. What you put there yourself
shows up on the next look. Folders inside it, hidden files and symbolic links are left out.

## Keep it running

Coppermind speaks plain HTTP and listens on this machine only. Leave HTTPS and the network to
something made for it. With Tailscale:

```sh
tailscale serve --bg --https=8810 http://127.0.0.1:4810
```

and as a systemd user service, here in NixOS:

```nix
systemd.user.services.coppermind = {
  wantedBy = [ "default.target" ];
  serviceConfig = {
    ExecStart = "${coppermind}/bin/coppermind serve --url https://MACHINE.TAILNET.ts.net:8810";
    Restart = "on-failure";
  };
};
```

`loginctl enable-linger` keeps it running while you are logged out.
Back up the storage folder like any other.

## Security

- Tokens and browser sessions are 256 random bits from the operating system, stored only as
  SHA-256 hashes.
- An uploaded HTML file is shown as text. SVG and rendered Markdown are sent with
  `Content-Security-Policy: sandbox`, so they have no scripts and no access to the site. Types that
  aren't known to be harmless are only downloaded.
- Thumbnails are made in a process of their own, with a time limit.
- Blood's cryptography is unaudited. Coppermind uses its SHA-256 and nothing else of it: no TLS,
  no encryption. The command leaves TLS to `curl`.
- Cookies don't tell ports apart. On `127.0.0.1` another program of yours on another port gets the
  cookie too, so give Coppermind a host name of its own if you run things you don't trust.
