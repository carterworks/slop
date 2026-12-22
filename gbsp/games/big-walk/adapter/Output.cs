using System;
using System.Collections.Concurrent;
using System.IO;
using BepInEx;

namespace BigWalkMinimap;

// The hub reads these files, so each is written to a temp file and moved into place to keep
// readers from ever seeing half of one. On Windows the hub may hold the target open without
// delete-sharing, so a move can fail now and then; state.json is simply written again on the
// next tick.
public static class Output
{
    public static readonly string Dir = Path.Combine(Paths.ConfigPath, "minimap");

    // Per file and per message so a repeating failure logs once, not every second, while a new
    // kind of failure, or the same one after a success in between, is still reported.
    static readonly ConcurrentDictionary<string, string> lastFailure = new();

    public static void WriteJson(string name, string json)
    {
        try
        {
            Directory.CreateDirectory(Dir);
            var path = Path.Combine(Dir, name);
            var temp = path + ".tmp";
            File.WriteAllText(temp, json);
            File.Move(temp, path, overwrite: true);
            lastFailure.TryRemove(name, out _);
        }
        catch (Exception e)
        {
            if (lastFailure.TryGetValue(name, out var last) && last == e.Message) return;
            lastFailure[name] = e.Message;
            Plugin.Logger.LogError($"Minimap: writing {name} failed: {e}");
        }
    }
}
