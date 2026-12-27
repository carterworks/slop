# aeyes

- Run `blood` inside `nix develop`. Never run Blood's installer or `blood update`; the version is
  pinned in `flake.nix`.
- To upgrade Blood, change `version` and the hashes in `flake.nix`, then run `blood pkg update`:
  first-party packages lock to the compiler's release tag.
- Blood changes often and breaks compatibility. Check syntax with `blood guide` and `blood guide std`
  rather than from memory.
- After an edit, run `blood test`. Before a commit, also run `blood check`, `blood build` and
  `blood lint FILE...` on the files you changed (a bare `blood lint` also reports on dependencies).
- `Containerfile` pins the compiler again. Change its version and hashes along with `flake.nix`.
- Integer overflow stops the whole server. Read numbers from requests and sources with
  `web.whole_in`, which bounds them.
- `bsqlite` is not all of SQLite: a subquery inside `VALUES` fails with `Error.Usage`.
- Read what a write returns with `returning_one`, `returning_opt` or `returning_all`. `scalar` and
  `query_as` go to a connection that only reads, and fail with `Error.Transaction`. A database in
  memory has no such connection, so most tests miss it: add each new route to `app_tests.blood`,
  which uses a file.
- Develop each version on a feature branch, committing progress as you go, then squash merge the
  branch into `main`.
