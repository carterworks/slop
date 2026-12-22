using Il2CppInterop.Runtime.InteropTypes.Arrays;
using Il2CppSystem.Collections.Generic;

namespace UnityEngine.Rendering.Universal
{
    public class UniversalAdditionalCameraData : MonoBehaviour
    {
        public bool renderPostProcessing { set { } }
        public void SetRenderer(int index) { }
    }

    public class UniversalRenderPipelineAsset : RenderPipelineAsset
    {
        public Il2CppReferenceArray<ScriptableRendererData> m_RendererDataList => throw null;
    }

    public class ScriptableRendererData : ScriptableObject
    {
        public List<ScriptableRendererFeature> rendererFeatures => throw null;
    }

    public class ScriptableRendererFeature : ScriptableObject { }
}
