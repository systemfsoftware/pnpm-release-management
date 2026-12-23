{ pkgs, dprint, comment-checker, bend }:
let
  inherit (pkgs.stdenv.hostPlatform) system;
  checkTools = [
    dprint.packages.${system}.default
    comment-checker.packages.${system}.comment-checker
    pkgs.nodejs_26
    pkgs.pnpm_12
    pkgs.deno
  ];
in
{
  default = pkgs.mkShell {
    packages = checkTools ++ [ bend.packages.${system}.default ];
  };

  ci = pkgs.mkShell {
    packages = [ pkgs.git ] ++ checkTools;
  };
}
