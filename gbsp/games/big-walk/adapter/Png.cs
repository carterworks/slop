using System;
using System.Buffers.Binary;
using System.IO;
using System.IO.Compression;
using System.Text;

namespace BigWalkMinimap;

// Unity's ImageConversion encoders crash through Il2CppInterop's Unity 6 array marshalling,
// so pixels are read back raw and encoded here.
public static class Png
{
    static readonly uint[] CrcTable = BuildCrcTable();

    // rgb is tightly packed RGB24 with the bottom row first, as Unity stores textures.
    public static byte[] Encode(byte[] rgb, int width, int height)
    {
        var stride = width * 3;
        using var pixels = new MemoryStream();
        // The map is encoded once and then reused, so spend the time on the smallest output. The
        // "Sub" filter stores each byte as its difference from the pixel to its left, which
        // compresses smooth terrain far better than raw values.
        using (var zlib = new ZLibStream(pixels, CompressionLevel.SmallestSize, leaveOpen: true))
        {
            var row = new byte[stride];
            for (var y = height - 1; y >= 0; y--)
            {
                var start = y * stride;
                for (var i = 0; i < stride; i++)
                    row[i] = (byte)(rgb[start + i] - (i >= 3 ? rgb[start + i - 3] : 0));
                zlib.WriteByte(1);
                zlib.Write(row);
            }
        }

        var header = new byte[13];
        BinaryPrimitives.WriteInt32BigEndian(header, width);
        BinaryPrimitives.WriteInt32BigEndian(header.AsSpan(4), height);
        header[8] = 8;
        header[9] = 2;

        using var png = new MemoryStream();
        png.Write(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 });
        WriteChunk(png, "IHDR", header);
        WriteChunk(png, "IDAT", pixels.ToArray());
        WriteChunk(png, "IEND", Array.Empty<byte>());
        return png.ToArray();
    }

    static void WriteChunk(Stream stream, string type, byte[] data)
    {
        Span<byte> word = stackalloc byte[4];
        BinaryPrimitives.WriteInt32BigEndian(word, data.Length);
        stream.Write(word);
        var typeBytes = Encoding.ASCII.GetBytes(type);
        stream.Write(typeBytes);
        stream.Write(data);
        BinaryPrimitives.WriteUInt32BigEndian(word, Crc(typeBytes, data));
        stream.Write(word);
    }

    static uint Crc(byte[] type, byte[] data)
    {
        var crc = 0xFFFFFFFFu;
        foreach (var b in type) crc = CrcTable[(crc ^ b) & 0xFF] ^ (crc >> 8);
        foreach (var b in data) crc = CrcTable[(crc ^ b) & 0xFF] ^ (crc >> 8);
        return crc ^ 0xFFFFFFFFu;
    }

    static uint[] BuildCrcTable()
    {
        var table = new uint[256];
        for (var n = 0u; n < 256; n++)
        {
            var c = n;
            for (var k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
            table[n] = c;
        }
        return table;
    }
}
