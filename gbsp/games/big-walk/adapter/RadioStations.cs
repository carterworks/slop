using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using UnityEngine;

namespace BigWalkMinimap;

public record StationListing(string name, float x, float z, string color);

// FM stations are unlocked at fixed BroadcastStations in the world. Like the puzzles, names and
// positions are written once to stations.json and state.json carries a bit per station, set
// when it's unlocked.
public static class RadioStations
{
    const float RetryInterval = 5f;

    static readonly List<int> stationIndices = new();
    static float nextTry;

    public static ulong Unlocked()
    {
        Load();
        // FmRadioManager.instance throws while the menus are up, before the world exists.
        if (WorldManager.instance == null || WorldManager.instance.fmRadioManager == null) return 0;
        ulong unlocked = 0;
        for (var i = 0; i < stationIndices.Count; i++)
            if (FmRadioManager.GetUnlockState(stationIndices[i], out _, out _))
                unlocked |= 1UL << i;
        return unlocked;
    }

    static void Load()
    {
        if (stationIndices.Count > 0 || Time.unscaledTime < nextTry) return;
        nextTry = Time.unscaledTime + RetryInterval;

        var setters = WorldMarkers.SceneObjects<MusicSetter>()
            .Where(s => s.musicGroup != null)
            .GroupBy(s => s.musicGroup.Pointer)
            .ToDictionary(g => g.Key, g => g.First());

        var stations = new List<(int index, StationListing listing)>();
        foreach (var station in WorldMarkers.SceneObjects<BroadcastStation>())
        {
            if (station.musicGroup == null) continue;
            var position = station.transform.position;
            setters.TryGetValue(station.musicGroup.Pointer, out var setter);
            var name = setter != null ? Label(setter.saveName.ToString()) : station.musicGroup.name;
            stations.Add((FmRadioManager.GetIndex(station.musicGroup),
                new StationListing(name, position.x, position.z, setter != null ? Minimap.Hex(setter.color) : null)));
        }
        if (stations.Count == 0) return;

        stations.Sort((a, b) => a.index.CompareTo(b.index));
        stationIndices.AddRange(stations.Select(s => s.index));
        Output.WriteJson("stations.json", JsonSerializer.Serialize(stations.Select(s => s.listing)));
    }

    // FmStationMadeUpFm -> Made Up FM
    static string Label(string saveName) =>
        Regex.Replace(Regex.Replace(saveName, "^FmStation", ""), "([a-z])([A-Z])", "$1 $2").Replace(" Fm", " FM");
}
