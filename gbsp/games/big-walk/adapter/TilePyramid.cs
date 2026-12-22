using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;

namespace BigWalkMinimap;

// Cuts a square map, delivered as equal chunks, into an XYZ pyramid of 256px PNG tiles at
// {dir}/{z}/{x}/{y}.png (y = 0 is north). Zoom 0 is one tile for the whole map; maxZoom is the
// chunks' native resolution. Images are RGB24 with the bottom row first, as Unity reads them.
public sealed class TilePyramid
{
    public const int TileSize = 256;

    readonly string dir;
    readonly int maxZoom;
    readonly int chunkSize;
    // Levels where a chunk shrinks below one tile are assembled whole, then cut at the end.
    readonly Dictionary<int, byte[]> smallLevels = new();
    readonly List<Task> writes = new();

    public TilePyramid(string dir, int maxZoom, int chunkSize)
    {
        this.dir = dir;
        this.maxZoom = maxZoom;
        this.chunkSize = chunkSize;
    }

    // column counts from the west, row from the south.
    public void AddChunk(byte[] rgb, int column, int row)
    {
        var image = rgb;
        var size = chunkSize;
        for (var z = maxZoom; z >= 0; z--)
        {
            if (size >= TileSize)
            {
                var (tiles, tileSize, zoom) = (image, size, z);
                writes.Add(Task.Run(() => WriteTiles(tiles, tileSize, zoom, column * tileSize / TileSize, row * tileSize / TileSize)));
            }
            else
            {
                var side = TileSize << z;
                if (!smallLevels.TryGetValue(z, out var level)) smallLevels[z] = level = new byte[side * side * 3];
                Blit(image, size, level, side, column * size, row * size);
            }
            if (z > 0) (image, size) = (Downsample(image, size), size / 2);
        }
    }

    public Task Finish()
    {
        foreach (var (z, level) in smallLevels)
            writes.Add(Task.Run(() => WriteTiles(level, TileSize << z, z, 0, 0)));
        return Task.WhenAll(writes);
    }

    void WriteTiles(byte[] image, int side, int z, int firstColumn, int firstRowFromSouth)
    {
        var tilesPerSide = 1 << z;
        for (var a = 0; a < side / TileSize; a++)
        for (var b = 0; b < side / TileSize; b++)
        {
            var tile = new byte[TileSize * TileSize * 3];
            for (var y = 0; y < TileSize; y++)
                System.Array.Copy(image, ((b * TileSize + y) * side + a * TileSize) * 3, tile, y * TileSize * 3, TileSize * 3);
            var x = firstColumn + a;
            var yFromNorth = tilesPerSide - 1 - (firstRowFromSouth + b);
            var path = Path.Combine(dir, z.ToString(), x.ToString(), $"{yFromNorth}.png");
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllBytes(path, Png.Encode(tile, TileSize, TileSize));
        }
    }

    static void Blit(byte[] source, int sourceSide, byte[] target, int targetSide, int x, int y)
    {
        for (var row = 0; row < sourceSide; row++)
            System.Array.Copy(source, row * sourceSide * 3, target, ((y + row) * targetSide + x) * 3, sourceSide * 3);
    }

    static byte[] Downsample(byte[] image, int side)
    {
        var half = side / 2;
        var result = new byte[half * half * 3];
        for (var y = 0; y < half; y++)
        for (var x = 0; x < half; x++)
        for (var c = 0; c < 3; c++)
        {
            var i = ((2 * y) * side + 2 * x) * 3 + c;
            var j = i + side * 3;
            result[(y * half + x) * 3 + c] = (byte)((image[i] + image[i + 3] + image[j] + image[j + 3] + 2) / 4);
        }
        return result;
    }
}
