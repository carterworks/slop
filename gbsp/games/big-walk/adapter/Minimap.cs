using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using Il2CppInterop.Runtime;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using Object = UnityEngine.Object;

namespace BigWalkMinimap;

public record PlayerState(string name, bool local, float x, float y, float z, float yaw, string color);
public record MapState(long version, float minX, float minZ, float size, int maxZoom);
public record State(List<PlayerState> players, MapState map, bool rendering, List<TrainState> trains, ulong solvedPuzzles, ulong unlockedStations);

// Unity objects may only be touched on the main thread, so the game is only read in Update;
// the files it writes are what other threads and the hub see.
public class Minimap : MonoBehaviour
{
    const int ChunkSize = 1024;
    const float SnapshotInterval = 1f;
    const float SpawnDelay = 5f;

    static volatile MapState map;
    static volatile bool renderRequested;
    static volatile bool encoding;
    static bool autoRenderTried;

    public int maxZoom = 5;
    float nextSnapshot;
    float localPlayerSince = -1;

    public Minimap(IntPtr ptr) : base(ptr) { }

    // The island never changes, so the tiles are rendered once, saved and reused on every launch;
    // deleting the tiles folder is how a player forces a new render on the next launch.
    public static readonly string TilesDir = Path.Combine(Output.Dir, "tiles");
    static readonly string MapInfoPath = Path.Combine(Output.Dir, "map.json");

    public static void LoadSavedMap()
    {
        if (!File.Exists(MapInfoPath) || !Directory.Exists(TilesDir)) return;
        try
        {
            var saved = JsonSerializer.Deserialize<MapState>(File.ReadAllText(MapInfoPath));
            if (saved is { maxZoom: > 0, size: > 0 }) map = saved;
        }
        catch (Exception e)
        {
            Plugin.Logger.LogWarning($"Minimap: ignoring unreadable map.json, the map will be rendered again: {e.Message}");
        }
    }

    void Update()
    {
        // Tried once per launch so a render that fails is not retried every frame.
        if (!autoRenderTried && map == null && WorldReady())
        {
            autoRenderTried = true;
            renderRequested = true;
        }

        if (renderRequested)
        {
            encoding = true;
            PublishState();
            try { RenderMap(); }
            catch (Exception e) { Plugin.Logger.LogError(e); encoding = false; }
            renderRequested = false;
        }

        if (Time.unscaledTime < nextSnapshot) return;
        nextSnapshot = Time.unscaledTime + SnapshotInterval;
        PublishState();
    }

    // Without terrain WorldBounds falls back to a box around the player, and that wrong map would
    // be saved and reused on every launch. The delay keeps the multi-second render from freezing
    // the game the moment the player spawns.
    bool WorldReady()
    {
        if (WorldManager.localPlayerCharacter == null)
        {
            localPlayerSince = -1;
            return false;
        }
        if (localPlayerSince < 0) localPlayerSince = Time.unscaledTime;
        return Time.unscaledTime - localPlayerSince >= SpawnDelay && Terrain.activeTerrains.Length > 0;
    }

    static void PublishState()
    {
        Output.WriteJson("state.json", JsonSerializer.Serialize(new State(CollectPlayers(), map, renderRequested || encoding, WorldMarkers.Trains(), WorldMarkers.SolvedPuzzles(), RadioStations.Unlocked())));
    }

    static List<PlayerState> CollectPlayers()
    {
        var result = new List<PlayerState>();
        var all = PlayerCharacter.allPlayerCharacters;
        if (all == null) return result;

        var local = WorldManager.localPlayerCharacter;
        for (var i = 0; i < all.Count; i++)
        {
            var pc = all[i];
            if (pc == null) continue;
            var pos = pc.transform.position;
            var facing = pc.cameraTransform != null ? pc.cameraTransform.forward : pc.transform.forward;
            var name = pc.playerNetworking != null ? pc.playerNetworking.moderationName : null;
            result.Add(new PlayerState(name ?? "", local != null && pc.Pointer == local.Pointer,
                pos.x, pos.y, pos.z, Mathf.Atan2(facing.x, facing.z), HeadColor(pc)));
        }
        return result;
    }

    static string HeadColor(PlayerCharacter pc)
    {
        return pc.looks == null ? null : Hex(pc.looks.headColor.color);
    }

    internal static string Hex(Color c) =>
        $"#{(int)(Mathf.Clamp01(c.r) * 255):x2}{(int)(Mathf.Clamp01(c.g) * 255):x2}{(int)(Mathf.Clamp01(c.b) * 255):x2}";

    void RenderMap()
    {
        SetCullingShowAll(true);
        var restoreFlares = HideFlares();
        try { RenderTiles(); }
        finally
        {
            restoreFlares();
            SetCullingShowAll(false);
        }
    }

    // The flare meshes draw a glow facing whichever camera is rendering and pulse on a timer, so
    // they washed whole tiles orange in some renders.
    static Action HideFlares()
    {
        var hidden = new List<Renderer>();
        foreach (var obj in Object.FindObjectsByType(Il2CppType.Of<Renderer>(), FindObjectsSortMode.None))
        {
            var renderer = obj.Cast<Renderer>();
            var shader = renderer.enabled ? renderer.sharedMaterial?.shader : null;
            if (shader == null || shader.name != "househouse/flare") continue;
            renderer.enabled = false;
            hidden.Add(renderer);
        }
        return () => hidden.ForEach(renderer => { if (renderer != null) renderer.enabled = true; });
    }

    // The game hides every region not visible from the player's current one, so the render would
    // otherwise only contain the area around the player.
    static void SetCullingShowAll(bool showAll)
    {
        var agent = HouseCulling.CullingAgent.Instance;
        if (agent == null) return;
        agent.neverCull = showAll;
        if (!showAll)
        {
            agent.Refresh(true);
            return;
        }

        var regions = agent.cullingVisibilityData?.allRegions;
        if (regions != null)
            foreach (var region in regions)
                if (region != null) region.state = HouseCulling.CullingState.Show;

        var locations = Object.FindObjectsByType(Il2CppType.Of<HouseCulling.CullingLocation>(), FindObjectsSortMode.None);
        foreach (var location in locations)
            location.Cast<HouseCulling.CullingLocation>().state = HouseCulling.CullingState.Show;
        Plugin.Logger.LogInfo($"Minimap: showing {regions?.Length ?? 0} culling regions, {locations.Length} locations");
    }

    void RenderTiles()
    {
        var bounds = WorldBounds();
        var size = Mathf.Max(bounds.size.x, bounds.size.z);
        var minX = bounds.center.x - size / 2;
        var minZ = bounds.center.z - size / 2;
        var chunks = (TilePyramid.TileSize << maxZoom) / ChunkSize;
        var chunkWorld = size / chunks;
        var height = bounds.max.y + 500;

        var go = new GameObject("MinimapCamera");
        var cam = go.AddComponent<Camera>();
        cam.enabled = false;
        cam.orthographic = true;
        cam.orthographicSize = chunkWorld / 2;
        cam.aspect = 1;
        cam.nearClipPlane = 1;
        cam.farClipPlane = height - bounds.min.y + 100;
        cam.clearFlags = CameraClearFlags.SolidColor;
        cam.backgroundColor = new Color(0.16f, 0.22f, 0.28f);
        var urp = go.AddComponent<UniversalAdditionalCameraData>();
        urp.renderPostProcessing = false;
        urp.SetRenderer(FeaturelessRendererIndex());
        go.transform.rotation = Quaternion.Euler(90, 0, 0);

        var rt = new RenderTexture(ChunkSize, ChunkSize, 24);
        cam.targetTexture = rt;
        var chunk = new Texture2D(ChunkSize, ChunkSize, TextureFormat.RGB24, false);
        var previousActive = RenderTexture.active;
        try
        {
            // A render the game dies in must not leave a map.json that vouches for half the tiles.
            File.Delete(MapInfoPath);
            if (Directory.Exists(TilesDir)) Directory.Delete(TilesDir, true);
            var pyramid = new TilePyramid(TilesDir, maxZoom, ChunkSize);
            for (var i = 0; i < chunks; i++)
            for (var j = 0; j < chunks; j++)
            {
                go.transform.position = new Vector3(minX + (i + 0.5f) * chunkWorld, height, minZ + (j + 0.5f) * chunkWorld);
                cam.Render();
                RenderTexture.active = rt;
                chunk.ReadPixels(new Rect(0, 0, ChunkSize, ChunkSize), 0, 0);
                pyramid.AddChunk(chunk.GetRawTextureData().AsSpan().ToArray(), i, j);
            }
            var rendered = new MapState(DateTimeOffset.UtcNow.ToUnixTimeSeconds(), minX, minZ, size, maxZoom);
            pyramid.Finish().ContinueWith(task =>
            {
                try
                {
                    if (task.IsFaulted) Plugin.Logger.LogError(task.Exception);
                    else
                    {
                        Output.WriteJson("map.json", JsonSerializer.Serialize(rendered));
                        map = rendered;
                        Plugin.Logger.LogInfo($"Minimap: rendered {size:F0}m map, zoom 0-{maxZoom}");
                    }
                }
                finally { encoding = false; }
            });
        }
        finally
        {
            RenderTexture.active = previousActive;
            cam.targetTexture = null;
            rt.Release();
            Object.Destroy(rt);
            Object.Destroy(chunk);
            Object.Destroy(go);
        }
    }

    // The main renderer's full-screen passes, such as fog and colour grading, assume a perspective
    // player camera. The game's mirror renderer has none, so the top-down tiles stay plain.
    static int FeaturelessRendererIndex()
    {
        var renderers = GraphicsSettings.currentRenderPipeline?.TryCast<UniversalRenderPipelineAsset>()?.m_RendererDataList;
        if (renderers == null) return 0;
        for (var i = 0; i < renderers.Length; i++)
            if (renderers[i] != null && renderers[i].rendererFeatures.Count == 0) return i;
        return 0;
    }

    static Bounds WorldBounds()
    {
        Bounds? bounds = null;
        foreach (var terrain in Terrain.activeTerrains)
        {
            var min = terrain.GetPosition();
            var terrainBounds = new Bounds();
            terrainBounds.SetMinMax(min, min + terrain.terrainData.size);
            bounds = Encapsulate(bounds, terrainBounds);
        }

        foreach (var player in CollectPlayers())
            bounds = Encapsulate(bounds, new Bounds(new Vector3(player.x, player.y, player.z), Vector3.one * 200));

        return bounds ?? new Bounds(Vector3.zero, new Vector3(2000, 200, 2000));
    }

    static Bounds Encapsulate(Bounds? into, Bounds other)
    {
        if (into is not { } b) return other;
        b.Encapsulate(other);
        return b;
    }
}
