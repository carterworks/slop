using System;
using Il2CppInterop.Runtime.InteropTypes;

namespace Il2CppSystem
{
    public class Object : Il2CppObjectBase
    {
        public Object() : base(IntPtr.Zero) { }
        public Object(IntPtr pointer) : base(pointer) { }
    }

    public class Type : Object { }
}

namespace Il2CppSystem.Collections.Generic
{
    public class List<T> : Object
    {
        public int Count => throw null;
        public T this[int index] => throw null;
    }
}
