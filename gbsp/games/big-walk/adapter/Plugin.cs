using System;
using BepInEx;
using BepInEx.Logging;
using BepInEx.Unity.IL2CPP;

namespace BigWalkMinimap;

[BepInPlugin("com.bigwalk.minimap", "Big Walk Minimap", "1.0.0")]
public class Plugin : BasePlugin
{
    internal static ManualLogSource Logger;

    public override void Load()
    {
        Logger = Log;
        var maxZoom = Config.Bind("Map", "MaxZoom", 5,
            "Most detailed tile level (2-6). The full map is 256 * 2^MaxZoom pixels across.").Value;

        Minimap.LoadSavedMap();
        var minimap = AddComponent<Minimap>();
        minimap.maxZoom = Math.Clamp(maxZoom, 2, 6);
    }
}
