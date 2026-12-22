# Adapters write files instead of talking to the hub over the network

An adapter hands state to the hub by writing files into a folder that its game plugin reads. The hub runs on the same machine as the game, every mod runtime can write a file while many cannot open a socket, and files outlive the game process, so last-known state needs no database. Big Walk's adapter was a web server before this and was changed to match.

## Consequences

The reader has to retry on a half-written file, and the only sign that a game has stopped is the age of its files. A source that pushes over the network can be added beside this one when a game needs it.
