self:
{ config, lib, ... }:
let
  cfg = config.services.gbsp;
in
{
  imports = [ (import ./options.nix self) ];

  config = lib.mkIf cfg.enable {
    systemd.user.services.gbsp = {
      Unit.Description = "GBSP hub";
      Service = {
        ExecStart = "${lib.getExe cfg.package} -port ${toString cfg.port}";
        Restart = "on-failure";
      };
      Install.WantedBy = [ "default.target" ];
    };
  };
}
