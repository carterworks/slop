using System;
using Il2CppInterop.Runtime.InteropTypes.Arrays;

namespace UnityEngine
{
    public class Object : Il2CppSystem.Object
    {
        public string name => throw null;
        public static void Destroy(Object obj) { }
        public static Il2CppReferenceArray<Object> FindObjectsByType(Il2CppSystem.Type type, FindObjectsSortMode sortMode) => throw null;
        public static bool operator ==(Object x, Object y) => throw null;
        public static bool operator !=(Object x, Object y) => throw null;
    }

    public class Component : Object
    {
        public GameObject gameObject => throw null;
        public Transform transform => throw null;
    }

    public class Behaviour : Component
    {
        public bool enabled { set { } }
    }

    public class MonoBehaviour : Behaviour
    {
        public MonoBehaviour() { }
        public MonoBehaviour(IntPtr pointer) { }
    }

    public class ScriptableObject : Object { }

    public sealed class GameObject : Object
    {
        public GameObject(string name) { }
        public Transform transform => throw null;
        public SceneManagement.Scene scene => throw null;
        public T AddComponent<T>() where T : Component => throw null;
    }

    public class Transform : Component
    {
        public Vector3 position { get => throw null; set { } }
        public Quaternion rotation { set { } }
        public Vector3 forward => throw null;
    }

    public sealed class Camera : Behaviour
    {
        public bool orthographic { set { } }
        public float orthographicSize { set { } }
        public float aspect { set { } }
        public float nearClipPlane { set { } }
        public float farClipPlane { set { } }
        public CameraClearFlags clearFlags { set { } }
        public Color backgroundColor { set { } }
        public RenderTexture targetTexture { set { } }
        public void Render() { }
    }

    public enum CameraClearFlags
    {
        SolidColor = 2,
    }

    public class Renderer : Component
    {
        public bool enabled { get => throw null; set { } }
        public Material sharedMaterial => throw null;
    }

    public class Material : Object
    {
        public Shader shader => throw null;
    }

    public sealed class Shader : Object { }

    public class Texture : Object { }

    public sealed class Texture2D : Texture
    {
        public Texture2D(int width, int height, TextureFormat textureFormat, bool mipChain) { }
        public void ReadPixels(Rect source, int destX, int destY) { }
        public Il2CppStructArray<byte> GetRawTextureData() => throw null;
    }

    public enum TextureFormat
    {
        RGB24 = 3,
    }

    public class RenderTexture : Texture
    {
        public RenderTexture(int width, int height, int depth) { }
        public static RenderTexture active { get => throw null; set { } }
        public void Release() { }
    }

    public sealed class Resources : Il2CppSystem.Object
    {
        public static Il2CppReferenceArray<Object> FindObjectsOfTypeAll(Il2CppSystem.Type type) => throw null;
    }

    public enum FindObjectsSortMode
    {
        None = 0,
    }

    public class Time : Il2CppSystem.Object
    {
        public static float unscaledTime => throw null;
    }

    public struct Mathf
    {
        public static float Atan2(float y, float x) => throw null;
        public static float Clamp01(float value) => throw null;
        public static float Max(float a, float b) => throw null;
    }

    public struct Vector3
    {
        public float x;
        public float y;
        public float z;
        public Vector3(float x, float y, float z) => throw null;
        public static Vector3 zero => throw null;
        public static Vector3 one => throw null;
        public static Vector3 forward => throw null;
        public static Vector3 operator +(Vector3 a, Vector3 b) => throw null;
        public static Vector3 operator *(Vector3 a, float d) => throw null;
    }

    public struct Quaternion
    {
        public static Quaternion Euler(float x, float y, float z) => throw null;
        public static Vector3 operator *(Quaternion rotation, Vector3 point) => throw null;
    }

    public struct Color
    {
        public float r;
        public float g;
        public float b;
        public Color(float r, float g, float b) => throw null;
    }

    public struct Rect
    {
        public Rect(float x, float y, float width, float height) => throw null;
    }

    public struct Bounds
    {
        public Bounds(Vector3 center, Vector3 size) => throw null;
        public Vector3 center => throw null;
        public Vector3 size => throw null;
        public Vector3 min => throw null;
        public Vector3 max => throw null;
        public void SetMinMax(Vector3 min, Vector3 max) { }
        public void Encapsulate(Bounds bounds) { }
    }
}

namespace UnityEngine.SceneManagement
{
    public struct Scene
    {
        public bool isLoaded => throw null;
    }
}

namespace UnityEngine.Rendering
{
    public class RenderPipelineAsset : ScriptableObject { }

    public sealed class GraphicsSettings : Object
    {
        public static RenderPipelineAsset currentRenderPipeline => throw null;
    }
}
