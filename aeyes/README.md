# aeyes

Pronounced "eyes". Tracks where you've spent yours: a media diet, kept in SQLite.

It is a sync server for KOReader and CrossPoint e-readers, which also writes what you read to a
diary. Other sources add what you watched and played.

## Run it

One binary, one database file. The same server does for one reader or for many: every row belongs to
an account, and accounts cannot see each other.

```sh
podman compose up -d
```

The first build compiles Blood's standard library and takes a few minutes. To run it without a
container, use `blood build -o aeyes` (see [Develop](#develop)) and start `./aeyes`. On x86-64 it
needs a CPU with AVX2.

| Variable | Default | |
| --- | --- | --- |
| `AEYES_DB` | `aeyes.db` | Database file, created if missing |
| `AEYES_PORT` | `7200` | |
| `AEYES_LISTEN` | `all` | `local` accepts connections from this machine only |
| `AEYES_REGISTRATION` | `open` | `closed` stops new accounts |
| `TZDIR` | `/usr/share/zoneinfo` | Where the machine keeps its time zones. The container has its own |
| `AEYES_TRUSTED_SERVERS` | | Media servers on a private network or without TLS that accounts may follow, as `http://nas:32400 http://nas:8096`. See [Plex and Jellyfin](#plex-and-jellyfin) |
| `AEYES_STEAM_KEY` | | A [Steam Web API key](https://steamcommunity.com/dev/apikey), shared by every account. Empty turns Steam off |

aeyes speaks plain HTTP, and readers send their key with every request. Beyond your own network, put
it behind a proxy that does TLS. With Caddy:

```
aeyes.example.com {
    reverse_proxy localhost:7200
}
```

If registration is open to the internet, limit the rate of `POST /users/create` there too. aeyes
itself allows ten wrong passwords per account per minute.

To back up while it runs, use `sqlite3 aeyes.db ".backup copy.db"`.

## Connect a reader

**KOReader**: open a book, then Tools → Progress sync → Custom sync server, and enter
`http://your-server:7200`. Then Register or Login from the same menu.

**CrossPoint**: Settings → Connectivity → CrossPoint Sync. Enter the same address as Sync Server
URL, choose CrossPoint as Server Type, then Sign Up or Authenticate. Bookmarks, clippings and reading
sessions sync as well as progress. Leave Send Metadata on, or the diary has no titles.

Both use the same account, so a book open on one can continue on the other if both hold the same
file.

## Read the diary

The diary uses the reader's login. The key is the MD5 of your password:

```sh
auth=(-H "x-auth-user: ada" -H "x-auth-key: $(printf %s 'password' | md5sum | cut -d' ' -f1)")
curl "${auth[@]}" 'http://localhost:7200/diary?from=2026-12-01&to=2026-12-31'
```

| Route | |
| --- | --- |
| `GET /diary?from=&to=` | Each day's works: seconds spent, fraction reached, times finished. Up to a year; the last 30 days by default |
| `GET /diary/works` | Every work: its lifetime total, its hours by year, and each time through |
| `PUT /diary/marks?id=&mark=&date=` | Say that you `started`, `finished` or `stopped` a work that day. `id` is the one `/diary/works` gives |
| `DELETE /diary/marks?id=&mark=&date=` | Take a mark back |
| `GET`, `PUT /diary/time-zone` | Where you live, as `{"time_zone": "America/Denver"}` |
| `GET`, `POST /tokens` | List your tokens, or make one with `{"name": "my site"}` |
| `DELETE /tokens/{id}` | Revoke one |
| `GET /sources` | What this server can follow, whom it follows for you, and the last error |
| `PUT /sources/{source}` | Follow `{"handle": "…"}` there. See [Sources](#sources) for what else some need |
| `DELETE /sources/{source}` | Stop. The diary keeps what it has |

Set your time zone first. KOReader and Steam do not send one, so without it an evening in Denver
counts towards the next day. Setting it later moves the days already recorded.

Your key can also delete your account, so give websites and scripts a token instead. It reads
`/diary` and `/diary/works` and nothing else, and you see it only once, when you make it:

```sh
curl "${auth[@]}" http://localhost:7200/tokens -d '{"name": "my site"}'
curl -H "Authorization: Bearer aeyes_…" http://localhost:7200/diary/works
```

### Times through

Reading a book again, or replaying a game, is a pass of its own, with its own start, finish and
hours:

```json
"passes": [
  {"state": "finished", "started": "2026-08-03", "finished": "2026-08-21", "stopped": null, "seconds": 28800, …},
  {"state": "open", "started": "2026-10-17", "finished": null, "stopped": null, "seconds": 28800, …}
]
```

A break never starts a new pass, however long: eight hours in August and eight in October are one
playthrough until something says otherwise. What does:

- **Films**: each viewing the source lists is a pass.
- **Seasons**: a season of a show is a work, and finishing every episode finishes a pass. Three
  episodes watched again start another.
- **Books**: reaching the last 2% finishes a pass. Going back and then on through two more tenths of
  the book starts another. Looking something up does not, and nor does a peek at the last page.
- **Games**: only you know. Mark the day you `finished`, or `started` over.

Marks also correct what aeyes got wrong, such as a finish on paper that no reader saw. Passes are
worked out afresh each time, so taking a mark back undoes everything it did. `started` is null when
nobody saw the beginning, and `finished` is null in a finished pass when nobody knows the day.

Sources that know a work by the same id, from TMDB or an ISBN, tell one story about it. A viewing
that two of them report within a day of each other is one viewing. Two from the same source are
always two.

## Sources

| Source | Gives | Handle |
| --- | --- | --- |
| KOReader | Position in each book | none, it pushes |
| CrossPoint | The same, plus time spent reading | none, it pushes |
| `letterboxd` | Films watched, from the public feed. The feed holds only recent entries | username |
| `plex` | Films and episodes watched, from the server's whole play history | Account number on the server. The owner is `1` |
| `jellyfin` | Films and episodes marked as played. It keeps only the last time each was | Username |
| `steam` | Time played | SteamID64, the 17-digit number. The profile's Game details must be public |

Sources with a handle are pulled every six hours. Steam reports only lifetime totals, so what you
played before connecting counts towards a game but not towards a day.

### Plex and Jellyfin

You run these yourself, so they also need the server's `url` and a `token`:

```sh
curl "${auth[@]}" -X PUT http://localhost:7200/sources/plex \
  -d '{"handle": "1", "url": "http://nas:32400", "token": "…", "imported_on": "2025-03-10"}'
```

- For Plex, use the owner's [`X-Plex-Token`](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/).
  For Jellyfin, make an API key in Dashboard → API Keys.
- `imported_on` is optional. If you once imported a watch history in bulk, everything in it carries
  the day of the import. What finished that day then counts as finished, on no known day.
- aeyes stores the token in its database as it is, and never shows it again. Whoever can read the
  database file can use it.
- A server is out of reach unless it speaks HTTPS at a public address, or `AEYES_TRUSTED_SERVERS`
  lists it. Accounts choose the address, so without this anyone with an account could have aeyes
  call into your network.

### Add one

A source only says what it saw, as `Sighting`s (`diary.blood`): a work, a moment, and one of

- `Spent`: a span of measured time
- `Tally`: a lifetime counter, as game platforms keep
- `Reached`: how far through
- `Finished`: got to the end. Each `key` is another time through

The diary does the rest: the same report twice counts once, and a counter that grew becomes time
spent. So a source that we **pull** is one module like `sources/letterboxd.blood`, with `is_handle`,
`url` and `parse`, plus a line each in the functions of `sources.blood`. If the source knows an id
that others share, such as TMDB's, giving it as the work's `identity` is all it takes to merge them. Scheduling, retries and
error reports come with that. A source that **pushes** is a route that calls `diary.record`, as
`sessions.blood` does.

## Develop

Written in [Blood](https://blood-lang.org), which is pre-alpha. `flake.nix` pins the compiler. On
NixOS, the compiler needs [`nix-ld`](https://github.com/nix-community/nix-ld).

```sh
nix develop
blood test
blood run
blood build -o aeyes
```

| File | |
| --- | --- |
| `diary.blood` | Where attention went. Every source ends here |
| `passes.blood` | Telling one time through a work from the next |
| `zones.blood` | Time zones by name |
| `trusted.blood` | Which private servers may be called |
| `accounts.blood` | Who may read and write what |
| `tokens.blood` | Tokens that only read the diary |
| `kosync.blood` | KOReader's protocol, and CrossPoint's richer positions |
| `annotations.blood`, `sessions.blood` | CrossPoint's bookmarks, clippings and reading sessions |
| `sources.blood`, `sources/` | What we pull, and when |
| `api.blood` | aeyes' own routes |
| `app.blood`, `web.blood` | Routing, and what every route shares |

SQLite comes from Blood's own `sql` and `sql.sqlite` packages, which use `bsqlite`, a
reimplementation in Blood rather than the C library. TLS to the sources is Blood's own too.
