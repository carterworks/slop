---
name: coppermind
description: Keep files on the user's own drive, Coppermind, and get a link to each. Use when the user should see or keep a file you made (a report, image, video, log), when they paste a link with /f/ from their Coppermind, or when they ask what is kept there.
---

# Coppermind

```sh
coppermind add chart.png -d "Latency before and after the fix" -t benchmark   # prints a link
some-command | coppermind add - --name output.log
coppermind search latency '#benchmark'     # every word must match; #word is a whole tag
coppermind list --limit 20
coppermind info LINK                       # JSON
coppermind get LINK -o /tmp/               # prints the path; -o - writes to standard output
```

- Give the user the link that `add` prints.
- Describe each file with `-d`: names and descriptions are what search looks at.
- Files stay until the user deletes them, and you can't change or delete what you added. Adding a file
  again makes a second one. So add finished files, not every draft, and no secrets.
- "Not connected" or "Send a token": the user makes a token under Tokens on the Coppermind page and
  runs `coppermind connect URL`. Don't ask them to paste the token into the chat.
