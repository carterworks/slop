using System.Collections.Generic;
using System.Text.Json;
using Il2CppInterop.Runtime;
using UnityEngine;

namespace BigWalkMinimap;

public record TrainState(string name, float x, float z, float yaw);
public record PuzzleListing(string name, float x, float z, bool variant);

// Trains and gourd puzzles sit in sub-scenes whose objects the culling system may deactivate,
// so they are found with FindObjectsOfTypeAll (which includes inactive objects) and cached.
public static class WorldMarkers
{
    const float RescanInterval = 5f;

    static float nextScan;
    static List<NetworkedTrain> trains = new();
    static Dictionary<SaveablePropName, RewardGourd> rewardGourds = new();
    static List<GourdPositionData.GourdListing> listings = new();

    public static List<TrainState> Trains()
    {
        Rescan();
        var result = new List<TrainState>();
        foreach (var train in trains)
        {
            if (train == null || train.hasCable) continue;
            // Car transforms sit at the origin while culled, but the positioners track the spline.
            // Only element 0 is read: the interop struct size differs from the native one, so later
            // elements come back at the wrong offsets.
            var positioners = train._trainCars;
            if (positioners == null || positioners.Length == 0) continue;
            var lead = positioners[0];
            var forward = lead._smoothRotation * Vector3.forward;
            var yaw = Mathf.Atan2(forward.x, forward.z);
            if (float.IsFinite(lead.position.x) && float.IsFinite(lead.position.z) && float.IsFinite(yaw))
                result.Add(new TrainState(train.gameObject.name, lead.position.x, lead.position.z, yaw));
        }
        return result;
    }

    // Puzzle names and positions never change, so they are written once to puzzles.json and
    // this only carries a bit per puzzle, in the same order. Up to 53 puzzles fit in a JSON
    // number, which JavaScript reads exactly up to 2^53.
    public static ulong SolvedPuzzles()
    {
        Rescan();
        ulong solved = 0;
        for (var i = 0; i < listings.Count; i++)
        {
            // Solving a puzzle releases its gourd (Loose); delivering the gourd home makes it Stashed.
            if (rewardGourds.TryGetValue(listings[i].saveablePropName, out var gourd) && gourd != null &&
                gourd.gourdState is GourdFlag.GourdState.Loose or GourdFlag.GourdState.Stashed)
                solved |= 1UL << i;
        }
        return solved;
    }

    // Trains and gourds live for the whole session, so scan once and only scan again if they
    // disappear (e.g. the world reloads). Scanning the scene every few seconds caused hitches.
    static bool CacheIsValid()
    {
        foreach (var train in trains) if (train == null) return false;
        foreach (var gourd in rewardGourds.Values) if (gourd == null) return false;
        return trains.Count > 0 && rewardGourds.Count > 0 && listings.Count > 0;
    }

    static void Rescan()
    {
        if (Time.unscaledTime < nextScan || CacheIsValid()) return;
        nextScan = Time.unscaledTime + RescanInterval;

        trains = SceneObjects<NetworkedTrain>();

        rewardGourds = new Dictionary<SaveablePropName, RewardGourd>();
        foreach (var gourd in SceneObjects<RewardGourd>())
            if (gourd.prop != null) rewardGourds[gourd.prop.saveablePropName] = gourd;

        if (listings.Count > 0) return;
        foreach (var map in SceneObjects<GourdMap>())
        {
            var data = map.positionData?.gourdListings;
            if (data == null) continue;
            var blacklist = new HashSet<SaveablePropName>();
            if (map.blacklist != null) foreach (var name in map.blacklist) blacklist.Add(name);
            for (var i = 0; i < data.Count; i++)
                if (!blacklist.Contains(data[i].saveablePropName)) listings.Add(data[i]);
            var list = new List<PuzzleListing>();
            foreach (var listing in listings)
                list.Add(new PuzzleListing(listing.saveablePropName.ToString(), listing.position.x, listing.position.z, listing.isVariantChallenge));
            Output.WriteJson("puzzles.json", JsonSerializer.Serialize(list));
            Plugin.Logger.LogInfo($"Minimap: {listings.Count} gourds, {rewardGourds.Count} in scene, {trains.Count} trains");
            break;
        }
    }

    internal static List<T> SceneObjects<T>() where T : Object
    {
        var result = new List<T>();
        foreach (var obj in Resources.FindObjectsOfTypeAll(Il2CppType.Of<T>()))
        {
            var component = obj.TryCast<T>();
            if (component is Component c && c.gameObject.scene.isLoaded) result.Add(component);
        }
        return result;
    }
}
