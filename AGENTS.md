# slop

A home for quick, vibe-coded projects. They share a repo and nothing else: each one should still
work if its folder were copied out on its own.

- **One subfolder per project.** Everything a project needs lives in its folder, including its own
  `README.md`, lockfiles and `AGENTS.md`. The top level holds only what serves the whole repo. Add
  a new project to the table in `README.md`.
- **Every project has a `flake.nix`** that provides its toolchain. Run a project's commands from
  its folder, in `nix develop`.
- **Projects are self-contained.** Relative paths in code, builds and config stay inside the
  project's folder. When two projects need the same code, copy it.
- **Commits are [conventional](https://www.conventionalcommits.org), scoped to the project's folder
  name**: `fix(podmaker): escape feed titles`. A commit changes one project; split work that spans
  several. Use the scope `slop` for the top level.
- **A GitHub Actions workflow serves one project.** Name it `.github/workflows/<project>.yml`,
  limit its `paths` to `<project>/**` and itself, and prefix its release tags: `<project>-v1.2.0`.

A project's own `AGENTS.md` adds to these rules.
