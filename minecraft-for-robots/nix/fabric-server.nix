# Minecraft 26.1 + Fabric 0.20.1, launched from pinned store paths: no downloads
# happen at runtime (unlike fabric-server-launch.jar, which fetches libraries).
{
  lib,
  fetchurl,
  jdk25_headless,
  writeShellScriptBin,
  jrePackage ? jdk25_headless,
}:

let
  # https://piston-meta.mojang.com/v1/packages/c4bfc5cc47b28f5dedcb9fac76d6dc1fd1f899a9/26.1.json
  # This is the bundler jar; Fabric extracts its nested libraries on first start.
  vanillaServer = fetchurl {
    url = "https://piston-data.mojang.com/v1/objects/3872a7f07a1a595e651aef8b058dfc2bb3772f46/server.jar";
    hash = "sha1-OHKn8HoaWV5lGu+LBY38K7N3L0Y=";
  };

  # https://meta.fabricmc.net/v2/versions/loader/26.1/0.20.1/profile/json
  # plus net.fabricmc:intermediary, which the installer adds on its own.
  libraries = {
    "org.ow2.asm:asm:9.10.1" = "sha256-7YJdEKsTmcjAy2aeaIzwyMgmKbTIOZtYNSto6SyhD8s=";
    "org.ow2.asm:asm-analysis:9.10.1" = "sha256-3t51ohMGtll07Nj4cRT/aXDwn7eUFXpMoJqyXIiMK/w=";
    "org.ow2.asm:asm-commons:9.10.1" = "sha256-bQq++3y/ly6hbts37BSDU3JQUGOkX5dqt+qIntlJeJU=";
    "org.ow2.asm:asm-tree:9.10.1" = "sha256-PfsNW2oQbNQLWyUOOZNfvy+Sf0R3VGpTaaOsYJzwUGs=";
    "org.ow2.asm:asm-util:9.10.1" = "sha256-G7mdCR+6JZfcbVEZPpu88NhEfn7Za9jwGYsYFS8JZVw=";
    "net.fabricmc:sponge-mixin:0.17.5+mixin.0.8.7" =
      "sha256-A/AGUCO/wwRdcb+5mHJFHZrVoIAKWg2sNKuMfVwTT10=";
    "net.fabricmc:fabric-loader:0.20.1" = "sha256-0MWgguB0EKr/neerGWqmtCNgAocPm6OtXBJg/M5REK0=";
    "net.fabricmc:intermediary:0.0.0" = "sha256-LgDFJ/HLesmWpZqSzLRpeNKfs9oEqj1LUhycc37jy3Q=";
  };

  fetchMaven =
    coordinate: hash:
    let
      parts = lib.splitString ":" coordinate;
      group = lib.replaceStrings [ "." ] [ "/" ] (builtins.elemAt parts 0);
      artifact = builtins.elemAt parts 1;
      version = builtins.elemAt parts 2;
    in
    fetchurl {
      url = "https://maven.fabricmc.net/${group}/${artifact}/${version}/${artifact}-${version}.jar";
      inherit hash;
    };

  classPath = lib.concatMapStringsSep ":" toString (lib.mapAttrsToList fetchMaven libraries);
in
writeShellScriptBin "minecraft-fabric-server" ''
  exec ${lib.getExe jrePackage} \
    -Dfabric.gameJarPath=${vanillaServer} \
    "$@" \
    -cp ${classPath} \
    net.fabricmc.loader.impl.launch.knot.KnotServer nogui
''
