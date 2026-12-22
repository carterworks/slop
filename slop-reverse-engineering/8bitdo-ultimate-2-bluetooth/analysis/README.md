# Static Analysis Artifacts

`adapter-1.03/` contains analysis of the decrypted JieLi `app.bin`:

- `adapter-app.strings`: complete ASCII string scan with file offsets.
- `strings.tsv`: Ghidra-defined strings and discovered references.
- `functions.tsv`: candidate function entries, sizes, and reference counts.
- `listing.txt`: linear pi32v2 disassembly.

The listing was generated with Ghidra 12.0.4 and
[`kagaimiq/ghidra-jieli`](https://github.com/kagaimiq/ghidra-jieli) commit
`b5e60122b6cd3e6b615387035994b8bed0ea1a26`.

The pi32v2 processor module is explicitly incomplete. Parallel instructions,
some instruction groups, stack behavior, and flow recovery are not fully
implemented. Linear sweep also disassembles embedded data. Addresses and raw
instructions are evidence; automatically inferred function boundaries and
p-code/decompiler output require manual validation.

The imported raw binary uses:

```text
language:    pi32v2:LE:32:default
base/entry:  0x01e000c0
```

Scripts under `ghidra/` seed the JLFS entry point, disassemble undefined
two-byte boundaries, and export the retained artifacts.

`controller/README.md` records cross-release YiChip ciphertext analysis,
excluded cipher families, and the remaining recovery requirements.
