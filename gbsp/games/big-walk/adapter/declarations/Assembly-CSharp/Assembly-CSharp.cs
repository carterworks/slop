using Il2CppInterop.Runtime.InteropTypes.Arrays;
using Il2CppSystem.Collections.Generic;
using UnityEngine;

public class WorldManager : MonoBehaviour
{
    public static WorldManager instance => throw null;
    public static PlayerCharacter localPlayerCharacter => throw null;
    public FmRadioManager fmRadioManager => throw null;
}

public class PlayerCharacter : MonoBehaviour
{
    public static List<PlayerCharacter> allPlayerCharacters => throw null;
    public Transform cameraTransform => throw null;
    public PlayerNetworking playerNetworking => throw null;
    public PlayerLooks looks => throw null;
}

public class PlayerNetworking : MonoBehaviour
{
    public string moderationName => throw null;
}

public class PlayerLooks : Il2CppSystem.Object
{
    public PlayerLookSet.LookColor headColor => throw null;
}

public class PlayerLookSet : ScriptableObject
{
    public struct LookColor
    {
        public Color color;
    }
}

public class FmRadioManager : MonoBehaviour
{
    public static bool GetUnlockState(int stationIndex, out bool isTransitioning, out float transitionTime) => throw null;
    public static int GetIndex(MusicGroup musicGroup) => throw null;
}

public class MusicGroup : ScriptableObject { }

public class MusicSetter : MonoBehaviour
{
    public MusicGroup musicGroup => throw null;
    public SavableSystem saveName => throw null;
    public Color color => throw null;
}

public class BroadcastStation : MonoBehaviour
{
    public MusicGroup musicGroup => throw null;
}

public enum SavableSystem { }

public enum SaveablePropName { }

public class NetworkedTrain : MonoBehaviour
{
    public bool hasCable => throw null;
    public Il2CppStructArray<TrainCarPositioner> _trainCars => throw null;
}

public struct TrainCarPositioner
{
    public Vector3 position;
    public Quaternion _smoothRotation;
}

public class Prop : MonoBehaviour
{
    public SaveablePropName saveablePropName => throw null;
}

public class RewardGourd : MonoBehaviour
{
    public Prop prop => throw null;
    public GourdFlag.GourdState gourdState => throw null;
}

public class GourdFlag : MonoBehaviour
{
    public enum GourdState
    {
        Loose = 1,
        Stashed = 2,
    }
}

public class GourdMap : MonoBehaviour
{
    public GourdPositionData positionData => throw null;
    public Il2CppStructArray<SaveablePropName> blacklist => throw null;
}

public class GourdPositionData : ScriptableObject
{
    public List<GourdListing> gourdListings => throw null;

    public struct GourdListing
    {
        public SaveablePropName saveablePropName;
        public Vector3 position;
        public bool isVariantChallenge;
    }
}

namespace HouseCulling
{
    public class CullingAgent : MonoBehaviour
    {
        public static CullingAgent Instance => throw null;
        public CullingVisibilityData cullingVisibilityData => throw null;
        public bool neverCull { set { } }
        public void Refresh(bool forceFullRefresh) { }
    }

    public class CullingVisibilityData : ScriptableObject
    {
        public Il2CppReferenceArray<CullingRegion> allRegions => throw null;
    }

    public class CullingRegion : ScriptableObject
    {
        public CullingState state { set { } }
    }

    public class CullingLocation : MonoBehaviour
    {
        public CullingState state { set { } }
    }

    public enum CullingState
    {
        Show = 1,
    }
}
