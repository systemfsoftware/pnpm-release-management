{
  pkgs,
  iplConfigHook,
  pnpm,
  src,
  pname,
  version ? "0",
  lockFile ? src + "/pnpm-lock.yaml",
  workspaceFile ? if pkgs.lib.isDerivation src then null else src + "/pnpm-workspace.yaml",
  # Directories the lockfile's `file:` tarballs live in, by path relative to
  # src, e.g. { ".deps" = <derivation holding *.tgz>; }. They have no URL
  # to fetch, so the store takes them from here.
  files ? { },
  # Scope -> registry URL. By default the `@scope:registry=` lines of src's .npmrc, which the store's `pnpm install`
  # reads because it runs at src's root whatever lockFile is. A caller whose src is a derivation (so its .npmrc cannot be
  # read at evaluation time) passes them here; a value given here replaces the .npmrc's lines entirely.
  registries ? null,
}:
let
  platforms = import ./pnpm-platforms.nix {
    inherit (pkgs) lib;
    platform = pkgs.stdenv.buildPlatform;
  };
  supported = if workspaceFile == null || !(builtins.pathExists workspaceFile)
    then { }
    else platforms.fromWorkspace workspaceFile;
  # A scope the repository routes to its own registry (`@scope:registry=` in src's .npmrc) is fetched from there; every
  # other package keeps the public registry's URL.
  pnpmLock = import ./pnpm-lock.nix { inherit (pkgs) lib; };
  npmrcFile = src + "/.npmrc";
  routed =
    if registries != null then registries
    else if pkgs.lib.isDerivation src || !(builtins.pathExists npmrcFile) then { }
    else pnpmLock.registriesFromNpmrc (builtins.readFile npmrcFile);
  tarballCacheData = (import ./pnpm-lock.nix { inherit (pkgs) lib; registries = routed; }).tarballCacheDataFor supported lockFile;

  # One fixed-output derivation per tarball, keyed by the integrity the lockfile
  # records. mitm-cache replays them as a registry, so pnpm installs offline.
  mitmCache = pkgs.mitm-cache.passthru.fetch {
    name = "${pname}-pnpm-mitm-cache-${version}";
    data = tarballCacheData;
  };

  # A frozen offline install reads only these, so an edit anywhere else in src keeps the store's derivation.
  installInputs =
    if pkgs.lib.isDerivation src then src
    else
      let
        inherit (pkgs) lib;
        workspace =
          if builtins.pathExists (src + "/pnpm-workspace.yaml")
          then import ./workspace-projects.nix { inherit lib src; }
          else { projects = [ ]; patchFiles = [ ]; };
        wanted =
          [ "pnpm-lock.yaml" "pnpm-workspace.yaml" "package.json" ".npmrc" ".pnpmfile.cjs" ]
          ++ workspace.patchFiles
          ++ map (dir: "${dir}/package.json") workspace.projects;
      in
      lib.cleanSourceWith {
        inherit src;
        name = "pnpm-install-inputs";
        filter = path: type:
          let rel = lib.removePrefix "${toString src.origSrc or src}/" (toString path);
          in if type == "directory" then lib.any (lib.hasPrefix "${rel}/") wanted else builtins.elem rel wanted;
      };

  # Lays each `files` derivation's tarballs into src where the lockfile's
  # `file:` paths name them.
  copyFiles = pkgs.lib.concatStrings (pkgs.lib.mapAttrsToList (dir: source: ''
    mkdir -p ${pkgs.lib.escapeShellArg dir}
    cp -r ${source}/. ${pkgs.lib.escapeShellArg dir}/
  '') files);

  # Not a fixed-output derivation: the cache holds the selected tarballs, and
  # pnpm only reads it. The store dir is the output, in the layout pnpm writes
  # (`v*/files` next to `v*/index.db`).
  store = pkgs.stdenvNoCC.mkDerivation {
    pname = "${pname}-pnpm-store";
    src = installInputs;
    inherit version mitmCache;
    postPatch = copyFiles;
    # A consumer's packageManager pin names whatever pnpm it uses on the host;
    # the store is built by the pnpm passed here, which must not fetch another.
    pnpm_config_manage_package_manager_versions = "false";
    nativeBuildInputs = [ pnpm iplConfigHook ];
    pnpmInstallFlags = [ "--store-dir=${placeholder "out"}" ];
    prePnpmInstall = import ./pnpm-mitm-replay.nix;
    dontInstall = true;
    dontFixup = true;
    buildPhase = ''
      runHook preBuild
      rm -rf "$out"/v*/tmp "$out"/v*/projects
      runHook postBuild
    '';
  };
in
{
  inherit mitmCache store copyFiles tarballCacheData;
}
