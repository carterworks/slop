self:
{ config, lib, ... }:
let
  cfg = config.services.gbsp;
in
{
  imports = [ (import ./options.nix self) ];

  config = lib.mkIf cfg.enable {
    systemd.user.services.gbsp = {
      description = "GBSP hub";
      wantedBy = [ "default.target" ];
      serviceConfig = {
        ExecStart = "${lib.getExe cfg.package} -port ${toString cfg.port}";
        Restart = "on-failure";
      };
    };
  };
}
