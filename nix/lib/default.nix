{ importPnpmLock }:
let
  iplFor = system: importPnpmLock.legacyPackages.${system};
in
{
  mkPnpmWorkspacePackages = args:
    let
      ipl = iplFor args.pkgs.stdenv.hostPlatform.system;
    in
    (import ./pnpm-workspace-packages.nix) (
      { inherit (ipl) iplConfigHook; } // args
    );

  mkPnpmConsumerStore = { pkgs, src, pname ? "consumer", pnpm ? pkgs.pnpm_12, files ? { }, lockFile ? src + "/pnpm-lock.yaml", workspaceFile ? if pkgs.lib.isDerivation src then null else src + "/pnpm-workspace.yaml" }:
    (import ./pnpm-store.nix {
      inherit pkgs src pname pnpm files lockFile workspaceFile;
      inherit (iplFor pkgs.stdenv.hostPlatform.system) iplConfigHook;
    }).store;

  mkProducerTarballs = args: import ./producer-tarballs.nix args;
}
