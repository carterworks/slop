{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.services.minecraft-fabric;

  inherit (lib)
    mkEnableOption
    mkIf
    mkOption
    types
    ;

  propertyValue = value: if lib.isBool value then lib.boolToString value else toString value;

  mapTools = ../tools;
  mapScript = "${mapTools}/map.mjs";
  mapFrames = "${cfg.map.outputDir}/frames";
  mapVideo = "${cfg.map.outputDir}/latest.mp4";
  rconPort = cfg.map.rconPort;

  properties =
    cfg.serverProperties
    // lib.optionalAttrs cfg.map.enable {
      # The map recorder flushes the world before each snapshot, so player
      # positions on disk match the frame. RCON is bound to all interfaces but the
      # firewall does not open this port; keep the password local anyway.
      enable-rcon = true;
      "rcon.port" = rconPort;
      "rcon.password" = cfg.map.rconPassword;
    };

  serverPropertiesFile = pkgs.writeText "server.properties" (
    "# Managed by services.minecraft-fabric\n"
    + lib.concatStringsSep "\n" (
      lib.mapAttrsToList (name: value: "${name}=${propertyValue value}") properties
    )
    + "\n"
  );

  whitelistFile = pkgs.writeText "whitelist.json" (
    builtins.toJSON (lib.mapAttrsToList (name: uuid: { inherit name uuid; }) cfg.whitelist)
  );

  opsFile = pkgs.writeText "ops.json" (
    builtins.toJSON (
      lib.mapAttrsToList (name: op: {
        inherit name;
        inherit (op) uuid level bypassesPlayerLimit;
      }) cfg.ops
    )
  );

  modsDir = pkgs.linkFarm "minecraft-mods" (
    map (mod: {
      name = "${mod.pname or "mod"}-${mod.version or "unstable"}.jar";
      path = mod;
    }) cfg.mods
  );

  preStart = pkgs.writeShellScript "minecraft-fabric-prestart" (
    ''
      set -eu
      umask 077
    ''
    + lib.optionalString (properties != { }) ''
      ${pkgs.coreutils}/bin/install -m 600 ${serverPropertiesFile} server.properties
    ''
    + lib.optionalString (cfg.whitelist != { }) ''
      ${pkgs.coreutils}/bin/install -m 600 ${whitelistFile} whitelist.json
    ''
    + lib.optionalString (cfg.ops != { }) ''
      ${pkgs.coreutils}/bin/install -m 600 ${opsFile} ops.json
    ''
    + lib.optionalString (cfg.mods != [ ]) ''
      ${pkgs.coreutils}/bin/rm -f mods
      ${pkgs.coreutils}/bin/ln -s ${modsDir} mods
    ''
    + ''
      ${pkgs.coreutils}/bin/install -m 600 ${pkgs.writeText "eula.txt" "eula=true\n"} eula.txt
    ''
  );

  keepSnapshots = lib.max 1 (cfg.backups.keepSeconds / cfg.backups.intervalSeconds);

  snapshotScript = pkgs.writeShellScript "minecraft-zfs-snapshot" ''
    exec ${config.boot.zfs.package}/bin/zfs snapshot \
      "${cfg.backups.dataset}@mc-$(${pkgs.coreutils}/bin/date -u +%Y%m%dT%H%M%SZ)"
  '';

  pruneScript = pkgs.writeShellScript "minecraft-zfs-prune" ''
    set -eu

    snapshots=$(${config.boot.zfs.package}/bin/zfs list -H -o name -t snapshot -s creation -r '${cfg.backups.dataset}')
    excess=$(( $(${pkgs.coreutils}/bin/printf '%s\n' "$snapshots" | ${pkgs.gnugrep}/bin/grep -cF '${cfg.backups.dataset}@mc-' || true) - ${toString keepSnapshots} ))

    if [ "$excess" -le 0 ]; then
      exit 0
    fi

    ${pkgs.coreutils}/bin/printf '%s\n' "$snapshots" \
      | ${pkgs.gnugrep}/bin/grep -F '${cfg.backups.dataset}@mc-' \
      | ${pkgs.coreutils}/bin/head -n "$excess" \
      | while IFS= read -r snapshot; do
          ${config.boot.zfs.package}/bin/zfs destroy "$snapshot"
        done
  '';

  # Flush the world so playerdata (positions, health) matches the snapshot.
  saveAllScript = pkgs.writeShellScript "minecraft-map-save" ''
    exec ${pkgs.nodejs}/bin/node ${mapScript} save \
      --host 127.0.0.1 \
      --port ${toString rconPort} \
      --password ${lib.escapeShellArg cfg.map.rconPassword}
  '';

  mapFrameScript = pkgs.writeShellScript "minecraft-map-frame" ''
    set -eu

    snapshots=$(${config.boot.zfs.package}/bin/zfs list -H -o name -t snapshot -s creation -r '${cfg.backups.dataset}')
    snapshot=$(${pkgs.coreutils}/bin/printf '%s\n' "$snapshots" \
      | ${pkgs.gnugrep}/bin/grep -F '@mc-' \
      | ${pkgs.coreutils}/bin/tail -n 1)
    name=''${snapshot##*@}

    exec ${pkgs.nodejs}/bin/node ${mapScript} frame \
      --snapshot "${cfg.dataDir}/.zfs/snapshot/$name" \
      --out '${mapFrames}' \
      --name "$name" \
      --width ${toString cfg.map.width} \
      --blocks ${toString cfg.map.blocks} \
      --max-blocks ${toString cfg.map.maxBlocks}
  '';

  mapVideoScript = pkgs.writeShellScript "minecraft-map-video" ''
    set -eu

    if ! ${pkgs.coreutils}/bin/ls '${mapFrames}'/*.png >/dev/null 2>&1; then
      exit 0
    fi

    exec ${pkgs.nodejs}/bin/node ${mapScript} video \
      --frames '${mapFrames}' \
      --out '${mapVideo}' \
      --seconds-per-frame ${toString cfg.map.secondsPerFrame} \
      --keep-hours ${toString (cfg.map.keepSeconds / 3600)} \
      --ffmpeg ${pkgs.ffmpeg}/bin/ffmpeg
  '';
in
{
  options.services.minecraft-fabric = {
    enable = mkEnableOption "the Minecraft Fabric server";

    package = mkOption {
      type = types.package;
      default = pkgs.callPackage ./fabric-server.nix { };
      defaultText = lib.literalExpression "pkgs.callPackage ./fabric-server.nix { }";
      description = "Fabric server package to run.";
    };

    eula = mkOption {
      type = types.bool;
      default = false;
      description = ''
        Whether you accept the [Minecraft EULA](https://www.minecraft.net/en-us/eula).
        Must be `true` for the server to start.
      '';
    };

    dataDir = mkOption {
      type = types.path;
      default = "/var/lib/minecraft";
      description = ''
        Working directory of the server. When backups are enabled this must be
        the mountpoint of {option}`services.minecraft-fabric.backups.dataset`.
      '';
    };

    user = mkOption {
      type = types.str;
      default = "minecraft";
      description = "User the server runs as.";
    };

    group = mkOption {
      type = types.str;
      default = "minecraft";
      description = "Group the server runs as.";
    };

    jvmArgs = mkOption {
      type = types.listOf types.str;
      default = [ "-Xmx4G" ];
      example = [
        "-Xms4G"
        "-Xmx4G"
        "-XX:+UseG1GC"
      ];
      description = "Arguments passed to the JVM.";
    };

    serverProperties = mkOption {
      type = types.attrsOf (
        types.oneOf [
          types.bool
          types.int
          types.float
          types.str
        ]
      );
      default = { };
      example = {
        motd = "robots only";
        difficulty = "hard";
        "max-players" = 20;
        "online-mode" = false;
      };
      description = ''
        Entries for `server.properties`, written on every start. Left empty the
        file is managed by the server itself.
      '';
    };

    whitelist = mkOption {
      type = types.attrsOf types.str;
      default = { };
      example = {
        "SomeRobot" = "069a79f4-44e9-4726-a5be-fca90e38aaf5";
      };
      description = "Players allowed to join, as name to UUID. Empty means `whitelist.json` is left alone.";
    };

    ops = mkOption {
      type = types.attrsOf (
        types.submodule {
          options = {
            uuid = mkOption {
              type = types.str;
              description = "Player UUID.";
            };
            level = mkOption {
              type = types.ints.between 1 4;
              default = 4;
              description = "Operator permission level.";
            };
            bypassesPlayerLimit = mkOption {
              type = types.bool;
              default = true;
              description = "Whether the operator may join a full server.";
            };
          };
        }
      );
      default = { };
      description = "Operators, as name to `{ uuid; level; bypassesPlayerLimit; }`. Empty means `ops.json` is left alone.";
    };

    mods = mkOption {
      type = types.listOf types.package;
      default = [ ];
      example = lib.literalExpression "[ pkgs.fabric-api ]";
      description = ''
        Jars exposed read-only through `mods/`. When empty `mods/` is unmanaged,
        so mods can also be dropped in by hand.
      '';
    };

    openFirewall = mkOption {
      type = types.bool;
      default = true;
      description = "Open the server port (taken from `serverProperties`).";
    };

    map = {
      enable = mkEnableOption "the isometric map recorder and timelapse video" // {
        default = true;
      };

      outputDir = mkOption {
        type = types.str;
        default = "/var/lib/minecraft-map";
        description = ''
          Where frames and the timelapse video are written. Keep this outside
          {option}`dataDir`, otherwise every frame is captured by the next ZFS
          snapshot and grows the snapshot history.
        '';
      };

      width = mkOption {
        type = types.ints.between 64 4096;
        default = 960;
        description = "Frame width and height in pixels.";
      };

      blocks = mkOption {
        type = types.ints.positive;
        default = 128;
        description = "Minimum diameter of the isometric ball in blocks. The ball is centred on the first online bots and grows in 3D so the farthest bot stays inside 70% of its radius.";
      };

      maxBlocks = mkOption {
        type = types.ints.positive;
        default = 4096;
        description = "Upper bound for the auto-fitted ball diameter.";
      };

      secondsPerFrame = mkOption {
        type = types.float;
        default = 0.5;
        description = "How long each snapshot is held in the timelapse video.";
      };

      keepSeconds = mkOption {
        type = types.ints.positive;
        default = cfg.backups.keepSeconds;
        description = "How far back map frames are kept.";
      };

      videoIntervalSeconds = mkOption {
        type = types.ints.positive;
        default = 300;
        description = "How often the timelapse video is re-encoded.";
      };

      rconPassword = mkOption {
        type = types.str;
        default = "minecraft-for-robots";
        description = ''
          Password for the local RCON connection used to run `save-all flush`
          before each snapshot. The port is not opened in the firewall.
        '';
      };

      rconPort = mkOption {
        type = types.port;
        default = 25575;
        description = "Local RCON port used for the save before each snapshot.";
      };
    };

    backups = {
      enable = mkEnableOption "ZFS snapshot backups" // {
        default = true;
      };

      dataset = mkOption {
        type = types.str;
        default = "";
        example = "zroot/data/minecraft";
        description = ''
          ZFS dataset that holds {option}`dataDir`; snapshots are taken of this
          dataset only. Required when backups are enabled.
        '';
      };

      intervalSeconds = mkOption {
        type = types.ints.positive;
        default = 30;
        description = "Seconds between snapshots.";
      };

      keepSeconds = mkOption {
        type = types.ints.positive;
        default = 24 * 60 * 60;
        description = ''
          How far back snapshots are kept. Combined with
          {option}`intervalSeconds` this determines how many snapshots exist.
        '';
      };
    };
  };

  config = mkIf cfg.enable {
    assertions = [
      {
        assertion = cfg.eula;
        message = "services.minecraft-fabric.eula must be set to true to run the server.";
      }
      {
        assertion = !cfg.backups.enable || cfg.backups.dataset != "";
        message = ''
          services.minecraft-fabric.backups.dataset must name the ZFS dataset holding
          ${cfg.dataDir}, for example "zroot/data/minecraft". Create it with
          `zfs create -o mountpoint=${cfg.dataDir} <dataset>`.
        '';
      }
      {
        assertion = !cfg.map.enable || cfg.backups.enable;
        message = "services.minecraft-fabric.map needs ZFS snapshots for its frames; enable backups or disable the map.";
      }
      {
        assertion = !cfg.map.enable || cfg.map.maxBlocks >= cfg.map.blocks;
        message = "services.minecraft-fabric.map.maxBlocks must be at least map.blocks.";
      }
    ];

    users.users.${cfg.user} = {
      isSystemUser = true;
      group = cfg.group;
      home = cfg.dataDir;
      createHome = false;
    };
    users.groups.${cfg.group} = { };

    systemd.tmpfiles.rules = [
      "d ${cfg.dataDir} 0700 ${cfg.user} ${cfg.group} -"
    ]
    ++ lib.optional cfg.map.enable "d ${cfg.map.outputDir} 0755 root root -";

    systemd.services.minecraft-fabric = {
      description = "Minecraft Fabric server";
      wantedBy = [ "multi-user.target" ];
      wants = [ "network-online.target" ];
      after = [ "network-online.target" ];
      unitConfig.RequiresMountsFor = [ cfg.dataDir ];
      serviceConfig = {
        Type = "simple";
        User = cfg.user;
        Group = cfg.group;
        WorkingDirectory = cfg.dataDir;
        ExecStartPre = preStart;
        ExecStart = "${cfg.package}/bin/minecraft-fabric-server ${lib.escapeShellArgs cfg.jvmArgs}";
        Restart = "on-failure";
        RestartSec = 10;
        TimeoutStopSec = 120;
        LimitNOFILE = 65536;
        NoNewPrivileges = true;
        PrivateTmp = true;
        ProtectHome = true;
        ProtectSystem = "strict";
        ReadWritePaths = [ cfg.dataDir ];
      };
    };

    networking.firewall.allowedTCPPorts = mkIf cfg.openFirewall [
      (cfg.serverProperties.server-port or 25565)
    ];

    systemd.services.minecraft-snapshot = mkIf cfg.backups.enable {
      description = "ZFS snapshot of ${cfg.backups.dataset}";
      serviceConfig = {
        Type = "oneshot";
        ExecStart = snapshotScript;
      }
      // lib.optionalAttrs cfg.map.enable {
        ExecStartPre = [ "-${saveAllScript}" ];
        ExecStartPost = [ "-${mapFrameScript}" ];
      };
    };

    systemd.timers.minecraft-snapshot = mkIf cfg.backups.enable {
      wantedBy = [ "timers.target" ];
      timerConfig = {
        Unit = "minecraft-snapshot.service";
        OnBootSec = "${toString cfg.backups.intervalSeconds}s";
        OnUnitActiveSec = "${toString cfg.backups.intervalSeconds}s";
        # Defaults to 1min, which would bunch the snapshots up.
        AccuracySec = "1s";
      };
    };

    systemd.services.minecraft-snapshot-prune = mkIf cfg.backups.enable {
      description = "Prune old snapshots of ${cfg.backups.dataset}";
      serviceConfig = {
        Type = "oneshot";
        ExecStart = pruneScript;
      };
    };

    systemd.timers.minecraft-snapshot-prune = mkIf cfg.backups.enable {
      wantedBy = [ "timers.target" ];
      timerConfig = {
        Unit = "minecraft-snapshot-prune.service";
        OnBootSec = "5min";
        OnUnitActiveSec = "5min";
      };
    };

    systemd.services.minecraft-map-video = mkIf (cfg.backups.enable && cfg.map.enable) {
      description = "Encode the Minecraft map frames into a timelapse";
      serviceConfig = {
        Type = "oneshot";
        ExecStart = mapVideoScript;
      };
    };

    systemd.timers.minecraft-map-video = mkIf (cfg.backups.enable && cfg.map.enable) {
      wantedBy = [ "timers.target" ];
      timerConfig = {
        Unit = "minecraft-map-video.service";
        OnBootSec = "${toString cfg.map.videoIntervalSeconds}s";
        OnUnitActiveSec = "${toString cfg.map.videoIntervalSeconds}s";
        AccuracySec = "1s";
      };
    };
  };
}
